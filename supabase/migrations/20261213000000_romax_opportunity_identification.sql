-- ROMAX ID-01: deterministic identification of client, site and contact.
-- Verified, unambiguous worker requests can be linked automatically on insert.
-- Other requests only receive proposals. Human corrections use romax_save_request_review.
-- Never creates directory records or touches an existing association. No backfill. Not applied to Cloud.

alter table public.commercial_clients add column aliases text[] not null default '{}'
  constraint commercial_clients_aliases_valid check (cardinality(aliases)<=20 and array_position(aliases,null) is null
    and octet_length(array_to_string(aliases,'|'))<=2000);
grant update (aliases) on public.commercial_clients to authenticated;

create schema romax_identity_private;
revoke all on schema romax_identity_private from public,anon,authenticated,service_role;

-- Lower case, no accents, single spaces: whole words can then be compared.
create function romax_identity_private.norm(p text) returns text
language sql immutable set search_path='' as $$
  select btrim(regexp_replace(translate(lower(coalesce(p,'')),'áéíóúüñÁÉÍÓÚÜÑ','aeiouunaeiouun'),'[^a-z0-9]+',' ','g'))
$$;

-- A legal name is usually written without its company suffix.
create function romax_identity_private.bare(p text) returns text
language sql immutable set search_path='' as $$
  select regexp_replace(romax_identity_private.norm(p),' (s a c|sac|s a a|saa|s a|sa|s r l|srl|e i r l|eirl)$','')
$$;

create function romax_identity_private.mentions(p_haystack text,p_needle text,p_min integer) returns boolean
language sql immutable set search_path='' as $$
  select length(p_needle)>=p_min and position(' '||p_needle||' ' in ' '||p_haystack||' ')>0
$$;

create function romax_identity_private.identify(p_org uuid,p_opportunity uuid,p_auto boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_op public.romax_opportunities%rowtype;
  v_email text; v_domain text; v_text text; v_verified boolean;
  v_public constant text[]:=array['gmail.com','googlemail.com','hotmail.com','hotmail.es','outlook.com','outlook.es','live.com',
    'msn.com','yahoo.com','yahoo.es','yahoo.com.pe','ymail.com','rocketmail.com','icloud.com','me.com','aol.com','proton.me',
    'protonmail.com','gmx.com','zoho.com','terra.com.pe','speedy.com.pe'];
  v_rejected uuid[]; v_signals jsonb; v_candidates jsonb; v_best integer; v_top uuid[];
  v_client uuid; v_site uuid; v_contact uuid; v_method text; v_status text; v_result jsonb;
  v_auto boolean:=false;
  v_sites uuid[]; v_contacts uuid[]; v_email_contacts uuid[]:='{}';
begin
  select * into v_op from public.romax_opportunities where organization_id=p_org and id=p_opportunity for update;
  if not found then return null; end if;
  -- A confirmed or manually chosen association is never touched.
  if v_op.commercial_client_id is not null or v_op.commercial_site_id is not null or v_op.commercial_contact_id is not null or v_op.match_status='confirmed' then return v_op.suggested_match; end if;

  select coalesce(array_agg(x::uuid order by x),'{}') into v_rejected
    from jsonb_array_elements_text(coalesce(v_op.suggested_match->'rejected_client_ids','[]'::jsonb)) x;
  v_email:=nullif(lower(btrim(coalesce(v_op.sender_email,''))),'');
  v_domain:=nullif(split_part(coalesce(v_email,''),'@',2),'');
  v_text:=romax_identity_private.norm(coalesce(v_op.subject,'')||' '||coalesce(v_op.snippet,''));
  -- Only the worker's own creation proves the sender was authenticated.
  v_verified:=v_op.source_system='gmail' and v_op.created_by is null
    and coalesce(v_op.classification_reason,'')='gmail_ai:verified_new_request';
  -- ROMAX's own mailbox domain identifies nobody.
  if v_domain is not null and exists(select 1 from public.romax_gmail_connections g
      where g.organization_id=p_org and split_part(lower(g.mailbox_email),'@',2)=v_domain) then
    v_email:=null; v_domain:=null;
  end if;

  with clients as (
    select c.id,c.business_name,c.legal_name,c.commercial_code,c.aliases from public.commercial_clients c
    where c.organization_id=p_org and c.is_active and not (c.id=any(v_rejected))
  ), contacts as (
    select k.id,k.commercial_client_id client_id,lower(btrim(k.email)) email
    from public.commercial_client_contacts k join clients c on c.id=k.commercial_client_id
    where k.organization_id=p_org and k.is_active
  ), signals as (
    select client_id,1 tier,'contact_email' method,v_email value,null::uuid site_id,id contact_id
      from contacts where email=v_email
    union all
    select distinct client_id,2,'corporate_domain',v_domain,null::uuid,null::uuid
      from contacts where v_domain is not null and not (v_domain=any(v_public)) and split_part(email,'@',2)=v_domain
    union all
    select c.id,3,n.method,n.needle,null,null from clients c
      cross join lateral (
        select 'business_name' method,romax_identity_private.bare(c.business_name) needle,4 minimum
        union all select 'legal_name',romax_identity_private.bare(c.legal_name),4
        union all select 'commercial_code',romax_identity_private.norm(c.commercial_code),4
        union all select 'alias',romax_identity_private.bare(a),3 from unnest(c.aliases) a
      ) n
      where romax_identity_private.mentions(v_text,n.needle,n.minimum)
    union all
    select s.commercial_client_id,4,n.method,n.needle,s.id,null from public.commercial_client_sites s
      join clients c on c.id=s.commercial_client_id
      cross join lateral (
        select 'site_code' method,romax_identity_private.norm(s.site_code) needle,3 minimum
        union all select 'site_name',romax_identity_private.norm(s.site_name),5
      ) n
      where s.organization_id=p_org and s.is_active and romax_identity_private.mentions(v_text,n.needle,n.minimum)
  )
  select coalesce(jsonb_agg(jsonb_build_object('client_id',client_id,'tier',tier,'method',method,'value',value,
      'site_id',site_id,'contact_id',contact_id) order by tier,client_id,method,value,site_id,contact_id),'[]'::jsonb)
    into v_signals from signals;

  if v_signals='[]'::jsonb then
    v_result:=case when cardinality(v_rejected)=0 then null else
      jsonb_build_object('version',1,'engine','rules-1','status','rejected','candidates','[]'::jsonb,
        'rejected_client_ids',to_jsonb(v_rejected)) end;
    update public.romax_opportunities set suggested_match=v_result,match_status='unmatched'
      where id=p_opportunity and organization_id=p_org
        and (suggested_match is distinct from v_result or match_status<>'unmatched');
    return v_result;
  end if;

  select min((s->>'tier')::integer) into v_best from jsonb_array_elements(v_signals) s;
  select array_agg(distinct (s->>'client_id')::uuid) into v_top from jsonb_array_elements(v_signals) s
    where (s->>'tier')::integer=v_best;
  select jsonb_agg(jsonb_build_object('client_id',client_id,'tier',tier,'evidence',evidence) order by tier,client_id)
    into v_candidates from (
      select s->>'client_id' client_id,min((s->>'tier')::integer) tier,
        jsonb_agg(jsonb_build_object('method',s->>'method','value',s->>'value') order by s->>'tier',s->>'method',s->>'value') evidence
      from jsonb_array_elements(v_signals) s group by 1
    ) g;

  -- One client at the best level. A shared domain is weaker than a different company named in the text.
  if cardinality(v_top)=1 and not (v_best=2 and exists(select 1 from jsonb_array_elements(v_signals) s
      where (s->>'tier')::integer in (3,4) and (s->>'client_id')::uuid<>v_top[1])
      and not exists(select 1 from jsonb_array_elements(v_signals) s
      where (s->>'tier')::integer in (3,4) and (s->>'client_id')::uuid=v_top[1])) then
    v_client:=v_top[1]; v_status:='proposed';
    select s->>'method' into v_method from jsonb_array_elements(v_signals) s
      where (s->>'client_id')::uuid=v_client order by (s->>'tier')::integer,s->>'method' limit 1;

    select coalesce(array_agg(distinct (s->>'contact_id')::uuid),'{}') into v_email_contacts
      from jsonb_array_elements(v_signals) s where (s->>'client_id')::uuid=v_client and s->>'contact_id' is not null;
    -- Site: one named in the text; otherwise the only site of the sender's contact.
    select coalesce(array_agg(distinct (s->>'site_id')::uuid),'{}') into v_sites
      from jsonb_array_elements(v_signals) s where (s->>'client_id')::uuid=v_client and s->>'site_id' is not null;
    if cardinality(v_sites)=0 and cardinality(v_email_contacts)=1 then
      select coalesce(array_agg(distinct site_id),'{}') into v_sites from (
        select l.commercial_site_id site_id from public.commercial_client_contact_sites l
          where l.organization_id=p_org and l.commercial_contact_id=v_email_contacts[1]
        union select k.commercial_site_id from public.commercial_client_contacts k
          where k.organization_id=p_org and k.id=v_email_contacts[1] and k.commercial_site_id is not null
      ) x join public.commercial_client_sites s on s.id=x.site_id and s.organization_id=p_org and s.is_active;
    end if;
    if cardinality(v_sites)=1 then v_site:=v_sites[1]; end if;

    -- Contact: the sender's address; otherwise a full name written in the text. Never "the only one".
    v_contacts:=v_email_contacts;
    if cardinality(v_contacts)=0 then
      select coalesce(array_agg(k.id order by k.id),'{}') into v_contacts from public.commercial_client_contacts k
        where k.organization_id=p_org and k.commercial_client_id=v_client and k.is_active
          and position(' ' in romax_identity_private.norm(k.full_name))>0
          and romax_identity_private.mentions(v_text,romax_identity_private.norm(k.full_name),5);
    end if;
    if cardinality(v_contacts)=1 then
      -- The review only accepts a contact whose legacy single site is empty or the chosen one.
      select k.id into v_contact from public.commercial_client_contacts k
        where k.organization_id=p_org and k.id=v_contacts[1] and (k.commercial_site_id is null or k.commercial_site_id=v_site);
    end if;
  else
    v_status:='ambiguous'; v_sites:='{}'; v_contacts:='{}';
  end if;

  v_result:=jsonb_build_object('version',1,'engine','rules-1','status',v_status,'method',v_method,
    'sender_verified',v_verified,'client_id',v_client,'site_id',v_site,'contact_id',v_contact,
    'site_candidates',to_jsonb(v_sites),'contact_candidates',to_jsonb(v_contacts),
    'candidates',v_candidates,'rejected_client_ids',to_jsonb(v_rejected));
  -- Automatic assignment is restricted to a trusted worker insert, never a browser RPC.
  -- Any competing client signal or duplicate contact blocks automatic assignment.
  v_auto:=p_auto and v_verified and v_client is not null and v_best in (1,2)
    and not exists(select 1 from jsonb_array_elements(v_signals) s
      where (s->>'client_id')::uuid<>v_client)
    and cardinality(v_email_contacts)<=1 and cardinality(v_sites)<=1 and cardinality(v_contacts)<=1
    and cardinality(v_rejected)=0;
  if v_auto then
    -- Text alone cannot verify a third-party contact; exact authenticated email can.
    if cardinality(v_email_contacts)<>1 then v_contact:=null; end if;
    v_result:=v_result||jsonb_build_object('assignment','automatic','assigned_at',clock_timestamp(),
      'client_id',v_client,'site_id',v_site,'contact_id',v_contact);
    update public.romax_opportunities set commercial_client_id=v_client,
      commercial_site_id=v_site,commercial_contact_id=v_contact,match_status='confirmed',
      suggested_match=v_result
      where id=p_opportunity and organization_id=p_org;
    return v_result;
  end if;
  update public.romax_opportunities
    set suggested_match=v_result,match_status=case v_status when 'proposed' then 'suggested' else 'ambiguous' end
    where id=p_opportunity and organization_id=p_org and (suggested_match is distinct from v_result
      or match_status<>case v_status when 'proposed' then 'suggested' else 'ambiguous' end);
  return v_result;
end $$;

-- New opportunities are identified as they arrive. A failure here never blocks the opportunity.
create function romax_identity_private.on_insert() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  begin
    perform romax_identity_private.identify(new.organization_id,new.id,coalesce(current_setting('role',true),'')='service_role');
  exception when others then
    raise warning 'romax identification skipped (%)',sqlstate;
  end;
  return null;
end $$;
create trigger romax_opportunities_identify after insert on public.romax_opportunities
for each row when (new.commercial_client_id is null) execute function romax_identity_private.on_insert();

create function romax_identity_private.require_reviewer(p_org uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
      where m.organization_id=p_org and m.user_id=auth.uid() and m.is_active
        and m.role in ('owner','admin','manager','quote_manager')
        and o.organization_type='provider_company' and o.status='active') then
    raise exception 'Access denied' using errcode='42501';
  end if;
end $$;

-- Recompute on request, for older opportunities or after the directory changed.
create function public.romax_opportunity_identify(p_org uuid,p_opportunity uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform romax_identity_private.require_reviewer(p_org);
  if not exists(select 1 from public.romax_opportunities where organization_id=p_org and id=p_opportunity) then
    raise exception 'Access denied' using errcode='42501';
  end if;
  return romax_identity_private.identify(p_org,p_opportunity);
end $$;

-- Rejects the clients currently proposed; they are not proposed again for this opportunity.
create function public.romax_opportunity_reject_identification(p_org uuid,p_opportunity uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_op public.romax_opportunities%rowtype; v_rejected jsonb; v_result jsonb;
begin
  perform romax_identity_private.require_reviewer(p_org);
  select * into v_op from public.romax_opportunities where organization_id=p_org and id=p_opportunity for update;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  if v_op.commercial_client_id is not null or v_op.match_status='confirmed' then
    raise exception 'Confirmed associations are corrected, not rejected' using errcode='22023';
  end if;
  if v_op.suggested_match is null or v_op.suggested_match->>'status'='rejected' then return v_op.suggested_match; end if;
  select coalesce(jsonb_agg(distinct id),'[]'::jsonb) into v_rejected from (
    select jsonb_array_elements_text(coalesce(v_op.suggested_match->'rejected_client_ids','[]'::jsonb)) id
    union select c->>'client_id' from jsonb_array_elements(coalesce(v_op.suggested_match->'candidates','[]'::jsonb)) c
  ) x;
  v_result:=jsonb_build_object('version',1,'engine','rules-1','status','rejected','candidates','[]'::jsonb,
    'rejected_client_ids',v_rejected,'rejected_by',auth.uid());
  update public.romax_opportunities set suggested_match=v_result,match_status='unmatched'
    where organization_id=p_org and id=p_opportunity;
  return v_result;
end $$;

revoke all on function romax_identity_private.norm(text),romax_identity_private.bare(text),
  romax_identity_private.mentions(text,text,integer),romax_identity_private.identify(uuid,uuid,boolean),
  romax_identity_private.on_insert(),romax_identity_private.require_reviewer(uuid),
  public.romax_opportunity_identify(uuid,uuid),public.romax_opportunity_reject_identification(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.romax_opportunity_identify(uuid,uuid),
  public.romax_opportunity_reject_identification(uuid,uuid) to authenticated;
