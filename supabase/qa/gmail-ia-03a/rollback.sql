-- Removes the shadow evaluation. Refuses while it holds human labels.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if exists(select 1 from public.romax_ai_shadow_labels) then
    raise exception 'shadow evaluation holds human labels; export them before removing';
  end if;
end $$;
drop table public.romax_ai_shadow_examples, public.romax_ai_shadow_evidence, public.romax_ai_shadow_usage,
  public.romax_ai_shadow_predictions, public.romax_ai_shadow_labels, public.romax_ai_shadow_items,
  public.romax_ai_shadow_runs;
do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc
    where pronamespace='public'::regnamespace and proname like 'romax_ai_shadow%' loop
    execute 'drop function '||f;
  end loop;
end $$;
commit;
