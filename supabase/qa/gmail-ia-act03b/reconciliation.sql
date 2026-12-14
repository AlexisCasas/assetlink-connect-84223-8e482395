-- ACT-03b candidate for disposable QA. Not a Cloud migration.
-- Held jobs use available_at=infinity; existing claim already excludes them.
create schema romax_reconciliation_private;
revoke all on schema romax_reconciliation_private from public,anon,authenticated,service_role;
create table romax_reconciliation_private.resolutions (
 organization_id uuid not null,
 queue_id uuid not null,
 outcome text not null check(outcome in ('handled_link','handled_no_opportunity','noncommercial','release')),
 opportunity_id uuid,
 reason text not null check(length(reason) between 3 and 500),
 actor_id uuid not null references auth.users(id),
 created_at timestamptz not null default clock_timestamp(),
 primary key(organization_id,queue_id),
 foreign key(organization_id,queue_id) references public.romax_gmail_ai_queue(organization_id,id),
 foreign key(organization_id,opportunity_id) references public.romax_opportunities(organization_id,id),
 check((outcome='handled_link')=(opportunity_id is not null))
);
alter table romax_reconciliation_private.resolutions enable row level security;
revoke all on romax_reconciliation_private.resolutions from public,anon,authenticated,service_role;
create trigger immutable_resolution before update or delete or truncate on romax_reconciliation_private.resolutions
 for each statement execute function public.romax_guard_gmail_import_audit();

create function romax_reconciliation_private.require_reviewer(p_org uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Access denied' using errcode='42501'; end if;
 perform 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
 where m.organization_id=p_org and m.user_id=auth.uid() and m.is_active
 and m.role in ('owner','admin','manager','quote_manager')
 and o.organization_type='provider_company' and o.status='active' for share of m;
 if not found then raise exception 'Access denied' using errcode='42501'; end if;
end $$;
create function public.romax_held_mail_list(p_org uuid,p_limit integer default 100,p_after uuid default null)
returns table(queue_id uuid,thread_id text,message_id text,created_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 perform romax_reconciliation_private.require_reviewer(p_org);
 if p_limit is null or p_limit not between 1 and 100 then raise exception 'invalid limit' using errcode='22023'; end if;
 return query select q.id,q.thread_id,q.message_id,q.created_at from public.romax_gmail_ai_queue q
 where q.organization_id=p_org and q.state in ('pending','retry') and q.available_at='infinity'
 and (p_after is null or q.id>p_after) order by q.id limit p_limit;
end $$;
create function public.romax_held_mail_resolve(p_org uuid,p_queue uuid,p_outcome text,p_reason text,p_opportunity uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q public.romax_gmail_ai_queue%rowtype; r romax_reconciliation_private.resolutions%rowtype;
 v_reason text:=btrim(coalesce(p_reason,'')); v_actor uuid:=auth.uid();
begin
 perform romax_reconciliation_private.require_reviewer(p_org);
 if p_outcome is null or p_outcome not in ('handled_link','handled_no_opportunity','noncommercial','release')
 or length(v_reason) not between 3 and 500 or ((p_outcome='handled_link')<>(p_opportunity is not null))
 then raise exception 'invalid resolution' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('romax_gmail_ai:'||p_org::text,0));
 select * into q from public.romax_gmail_ai_queue where organization_id=p_org and id=p_queue for update;
 if not found then raise exception 'Held mail unavailable' using errcode='P0002'; end if;
 select * into r from romax_reconciliation_private.resolutions where organization_id=p_org and queue_id=p_queue;
 if found then
 return jsonb_build_object('outcome',case when r.actor_id=v_actor and r.outcome=p_outcome and r.reason=v_reason
 and r.opportunity_id is not distinct from p_opportunity then 'unchanged' else 'already_resolved' end);
 end if;
 if q.state not in ('pending','retry') or q.available_at<>'infinity' then raise exception 'Held mail unavailable' using errcode='P0002'; end if;
 if p_opportunity is not null then
 perform 1 from public.romax_opportunities where organization_id=p_org and id=p_opportunity and status<>'discarded' for share;
 if not found then raise exception 'Opportunity unavailable' using errcode='22023'; end if;
 end if;
 if p_outcome='release' then
 perform 1 from public.romax_gmail_ai_settings where organization_id=p_org and classification_enabled and not auto_actions_enabled for share;
 if not found then raise exception 'Supervised classification required' using errcode='22023'; end if;
 end if;
 insert into romax_reconciliation_private.resolutions(organization_id,queue_id,outcome,opportunity_id,reason,actor_id)
 values(p_org,p_queue,p_outcome,p_opportunity,v_reason,v_actor);
 update public.romax_gmail_ai_queue set state=case when p_outcome='release' then q.state else 'done' end,
 available_at=clock_timestamp(),lease_token=null,lease_until=null,error_code=null
 where organization_id=p_org and id=p_queue;
 return jsonb_build_object('outcome','resolved');
end $$;
revoke all on function romax_reconciliation_private.require_reviewer(uuid),public.romax_held_mail_list(uuid,integer,uuid),public.romax_held_mail_resolve(uuid,uuid,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.romax_held_mail_list(uuid,integer,uuid),public.romax_held_mail_resolve(uuid,uuid,text,text,uuid) to authenticated;
