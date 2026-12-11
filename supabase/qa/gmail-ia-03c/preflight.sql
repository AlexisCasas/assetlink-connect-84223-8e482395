-- GMAIL-IA-03C preflight. Read-only: run before applying the shadow migration.
\set ON_ERROR_STOP on
begin read only;
do $$
begin
  if exists(select 1 from pg_class where relnamespace='public'::regnamespace and relname like 'romax_ai_shadow%')
     or exists(select 1 from pg_proc where pronamespace='public'::regnamespace and proname like 'romax_ai_shadow%') then
    raise exception 'preflight: shadow objects already exist';
  end if;
  if to_regclass('public.organizations') is null or to_regclass('public.organization_members') is null
     or to_regtype('public.organization_member_role') is null
     or to_regprocedure('public.romax_guard_gmail_import_audit()') is null
     or not exists(select 1 from pg_proc where pronamespace='public'::regnamespace and proname='has_organization_role') then
    raise exception 'preflight: a required object is missing';
  end if;
end $$;
rollback;
\echo ROMAX_GMAIL_IA_03C_PREFLIGHT=PASS
