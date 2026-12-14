-- QA rollback. Refuse to destroy recorded human decisions.
\set ON_ERROR_STOP on
begin;
lock table romax_reconciliation_private.resolutions in access exclusive mode;
do $guard$
begin
 if exists (select 1 from romax_reconciliation_private.resolutions) then
  raise exception 'Rollback refused: recorded reconciliation decisions exist';
 end if;
end;
$guard$;
drop function public.romax_held_mail_resolve(uuid,uuid,text,text,uuid);
drop function public.romax_held_mail_list(uuid,integer,uuid);
drop table romax_reconciliation_private.resolutions;
drop function romax_reconciliation_private.require_reviewer(uuid);
drop schema romax_reconciliation_private;
commit;
