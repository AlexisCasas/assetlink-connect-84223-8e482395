-- GMAIL-IA-03C postcheck. Read-only: run right after applying the shadow migration.
\set ON_ERROR_STOP on
begin read only;
do $$
declare v_tables int; v_bad int;
begin
  select count(*) into v_tables from pg_class
    where relnamespace='public'::regnamespace and relkind='r' and relname like 'romax_ai_shadow%';
  if v_tables<>7 then raise exception 'postcheck: expected 7 tables, found %', v_tables; end if;

  select count(*) into v_bad from pg_class c
    where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname like 'romax_ai_shadow%'
      and (not c.relrowsecurity
        or has_table_privilege('anon',c.oid,'select,insert,update,delete,truncate')
        or has_table_privilege('authenticated',c.oid,'insert,update,delete,truncate'));
  if v_bad<>0 then raise exception 'postcheck: % tables without RLS or with excess privileges', v_bad; end if;

  select count(*) into v_bad from pg_proc p
    where p.pronamespace='public'::regnamespace and p.proname like 'romax_ai_shadow%'
      and (p.prosecdef
        or has_function_privilege('anon',p.oid,'execute')
        or has_function_privilege('authenticated',p.oid,'execute'));
  if v_bad<>0 then raise exception 'postcheck: % functions exposed or security definer', v_bad; end if;

  if exists(select 1 from public.romax_ai_shadow_runs) then
    raise exception 'postcheck: a fresh install must hold no evaluations';
  end if;
end $$;
rollback;
\echo ROMAX_GMAIL_IA_03C_POSTCHECK=PASS
