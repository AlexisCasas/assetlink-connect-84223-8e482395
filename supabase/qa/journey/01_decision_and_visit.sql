-- Stage 1: people decide about the visit, and record what the visit found.
-- Variables from the script that computed the suggestion: suggested1, rules, evidence1, suggested2, evidence2.
\set ON_ERROR_STOP on
CREATE FUNCTION pg_temp.as_user(p_id uuid) RETURNS void LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claim.sub',coalesce(p_id::text,''),true);
 SELECT set_config('request.jwt.claims',json_build_object('sub',p_id,'role','authenticated')::text,true);
$$;
BEGIN;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d2100000-0000-4000-8000-000000000001');
-- Request 1: the screen suggested "requires visit" and the owner confirms it.
SELECT public.romax_visit_decide('d2200000-0000-4000-8000-00000000000a','d2300000-0000-4000-8000-000000000001',0,'d2400000-0000-4000-8000-000000000001',
  'required',:'suggested1',:'rules',:'evidence1'::jsonb,'');
-- Request 2: the screen suggested "probably not"; the owner confirms "no visit".
SELECT public.romax_visit_decide('d2200000-0000-4000-8000-00000000000a','d2300000-0000-4000-8000-000000000002',0,'d2400000-0000-4000-8000-000000000002',
  'not_required',:'suggested2',:'rules',:'evidence2'::jsonb,'');
-- A visit result for request 2 is refused: nobody decided it needs a visit.
SELECT public.romax_visit_result_record('d2200000-0000-4000-8000-00000000000a','d2300000-0000-4000-8000-000000000002',0,'d2400000-0000-4000-8000-000000000003',
  (current_date - 1),'Técnico Sintético','Intento de resultados sin visita','','','[]') ->> 'outcome' AS refused_without_visit \gset
SELECT pg_temp.as_user('d2100000-0000-4000-8000-000000000004');
-- Request 1: the technician's findings, typed by a person. The electrician's quantity was not measured.
SELECT public.romax_visit_result_record('d2200000-0000-4000-8000-00000000000a','d2300000-0000-4000-8000-000000000001',0,'d2400000-0000-4000-8000-000000000004',
  (current_date - 1),'Técnico Sintético','Tablero general con cableado antiguo; recorrido de 40 m hasta el tablero secundario.',
  E'Acceso solo en la mañana\nTrabajo en altura',E'Plano unifilar del tablero',
  '[{"item_type":"material","description":"Cable sintético 10 mm","quantity":"40","unit_code":"M","note":"Medido en sitio"},
    {"item_type":"material","description":"Tubo sintético 1 pulgada","quantity":"2","unit_code":"M","note":null},
    {"item_type":"labor","description":"Electricista (jornada)","quantity":null,"unit_code":"und","note":"Cantidad por definir"},
    {"item_type":"equipment","description":"Andamio sintético","quantity":"1","unit_code":"und","note":null}]');
RESET ROLE;
COMMIT;
\echo refused_without_visit=:refused_without_visit
