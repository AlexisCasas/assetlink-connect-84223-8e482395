# ROMAX — primera prueba completa de cotización asistida (datos sintéticos)

Estado: **borrador para revisión**. Nada de esto está aplicado en la base de Cloud, fusionado ni desplegado. Todos los datos son ficticios.

## Recorrido y qué parte es real

| # | Paso | Qué existe | Cómo se prueba | Qué sigue simulado |
|---|------|------------|----------------|--------------------|
| 1 | Correo y solicitud | Solicitudes de Gmail ya registradas (clasificación IA, alertas). | Dos filas `source_system='gmail'` creadas a mano con asunto y resumen ficticios. | **Gmail no se lee**: el piloto sigue detenido. |
| 2 | Visita técnica | VISIT-01: reglas puras (`romaxVisit.ts`), decisión humana guardada (`romax_visit_decide`). | La sugerencia se calcula con el texto guardado; una persona confirma. Una solicitud sugiere «requiere», otra «probablemente no». | La sugerencia no usa IA ni adjuntos. |
| 3 | Resultados de la visita | **Nuevo (VISIT-02)**: `romax_visit_results`, función `romax_visit_result_record`, panel en la pestaña «Visita técnica». Solo se registran si una persona decidió «requiere visita». | pgTAP + recorrido de base de datos + pruebas de pantalla. | Los resultados se escriben a mano; no hay formulario de campo ni fotos. |
| 4 | Análisis | `OpportunityAnalysisView` y `romax_save_opportunity_analysis_v2`. **Nuevo**: botón «Agregar resultados de la visita» (solo agrega, nunca reemplaza, nunca pone precios) y tarjeta «Datos que faltan» (`analysisGaps`). | Se arma el borrador desde la visita, se señalan faltantes (p. ej. cantidad de mano de obra), una persona los completa, se guarda con la función real. | La IA no analiza; los datos técnicos son manuales. |
| 5 | Precios | Tarifas, vigencia, aprobación, `romax_decide_item_price` (origen por línea). | Una tarifa aprobada, una pendiente (exige motivo) y dos precios manuales (exigen motivo). | Tarifas ficticias. Las 267 tarifas reales de Cloud no se tocan. |
| 6 | Cotización | `romax_save_quote_draft_v2`, Excel cliente y detalle interno (`romaxQuoteDetailed.ts`). | Una versión guardada; ambos Excel salen de **esa misma fila**. El detalle interno solo se genera con `romax_can_read_rates`. | No se envía nada. La versión queda como borrador y simulación (una tarifa sigue por revisar). |

## Pruebas

- `tests/romax-visit-results.test.ts` (5) y `tests/romax-journey.test.ts` (3): lógica pura encadenada.
- `tests/ui/visit-results.test.tsx` (4): pantalla (flag apagado, sin decisión «requiere», registro, importación al borrador).
- `supabase/tests/romax_visit_results.test.sql` (pgTAP, 34): permisos, idempotencia, revisiones, inmutabilidad, «sin decisión no hay resultados».
- `.github/workflows/romax-journey.yml`: base desechable con todas las migraciones y el recorrido completo (`supabase/qa/journey/*.sql` + `scripts/qa/romax_journey.ts`), más la reversión de la migración nueva y su reaplicación.

Verificaciones del recorrido (fallan el flujo si no se cumplen): quién ve qué (cotizador con costos sí; sin permiso de costos no; lector no ve cotizaciones, resultados ni decisiones), origen de cada precio (`catalogo_aprobado`, `catalogo_por_revisar`, `manual` ×2) con una sola línea «por revisar», cantidades iguales a las escritas por la persona, totales iguales a la versión guardada, el Excel del cliente sin motivos, ids, costos ni códigos de origen, y ninguna solicitud marcada como cotizada ni enviada.

Límite: en el equipo de desarrollo no hay Docker, así que las partes de base de datos solo se ejecutan en CI. Las partes puras, la pantalla, tsc, eslint y el build sí se ejecutaron localmente.

## Adjuntos: estado y qué falta

Existen la detección y el registro de adjuntos (`romax_opportunity_attachments`). La cadena de escaneo → lectura → revisión humana está en PR en borrador (#207→#225) y **no está en producción**. Para conectarla hace falta, en este orden: (1) servidor de escaneo con firmas de antivirus actualizadas, (2) entorno de lectura aislado con su identidad de servicio, (3) presupuesto aprobado y límites, (4) aplicar sus migraciones, (5) revisión humana de cada lectura antes de que llegue al análisis (ya diseñada en `DocumentAnalysisImport`). Esta prueba **no** lee documentos ni desactiva ningún control.

## Qué falta para una solicitud real

1. Aplicar la migración de VISIT-01 y de VISIT-02 (con aprobación) y activar `VITE_ROMAX_VISIT_ENABLED` y `VITE_ROMAX_VISIT_RESULTS_ENABLED` en Vercel con un nuevo despliegue.
2. Tarifas vigentes y aprobadas: hoy solo 1 de 267 está aprobada.
3. Reanudar el piloto de Gmail (decisión del usuario; no se toca aquí).
4. Adjuntos (sección anterior) si la solicitud los trae.
5. Una persona decide cada paso; el sistema no envía correos ni cotizaciones.

## Plan para fusionar, migrar y desplegar (NO ejecutado — requiere autorización)

Orden propuesto, cada paso con su reversión:

1. **Fusionar PR #232 (VISIT-01) y el PR de esta rama** hacia `productization/mvp`. Con los flags apagados no cambia nada visible. *Reversión:* revertir el merge; ningún dato depende de ello.
2. **Aplicar `20261222120000_romax_visit_decisions.sql`** en Cloud (por la vía acordada, nunca `supabase db push`). Es aditiva: tabla, vista y función nuevas. *Reversión:* `supabase/rollback/20261222120000_romax_visit_decisions.sql` (borra solo lo agregado y las decisiones registradas).
3. **Aplicar `20261222130000_romax_visit_results.sql`** (requiere la anterior). *Reversión:* `supabase/rollback/20261222130000_romax_visit_results.sql`, antes que la del paso 2.
4. **Nuevo despliegue manual en Vercel** con los dos flags en `true` (el deploy de producción es manual tras cada merge). *Reversión:* poner los flags en `false` y redesplegar, o promover el despliegue anterior (`dpl_Cr1afU8pEm5BiVHUBzpWt2bW6M4p`, commit `bacb97c`).
5. Comprobar con una solicitud ficticia creada a mano antes de usar una real.

No se toca: cron, piloto de Gmail, presupuesto, banderas de IA, adjuntos.
