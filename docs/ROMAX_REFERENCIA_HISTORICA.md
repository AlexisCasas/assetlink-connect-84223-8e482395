# ROMAX · Trabajos anteriores como referencia (HIST-REF-01)

## Qué hace
Desde el análisis de una solicitud, una persona busca cotizaciones anteriores relacionadas, ve por qué aparecen y de dónde vienen, revisa sus partidas y elige una como **referencia**. Tras confirmarla, entra al borrador del análisis **sin cantidad, sin unidad y sin precio**, con su origen guardado. La persona completa a mano. Nada se guarda hasta pulsar «Guardar análisis».

## Qué se reutilizó
- Historial importado: `commercial_quote_history`, `…_line_items`, `…_sale_confirmations`, `commercial_quote_line_reviews` (solo lectura, sin cambios).
- Los tipos de partida (`suggestHistoricalRole`) pasaron a `romaxHistoricalRole.ts` y los usa también la pantalla de revisión (una sola regla).
- Guardado del análisis: `romax_save_opportunity_analysis_v3` es v2 más el origen por partida (v1/v2 no cambian). Columna `source_reference` ya existía y estaba sin usar.
- Precios: no se tocan. Siguen naciendo solo de `romax_item_price_decisions` (tarifa aplicable o decisión manual con motivo).

## Reglas
- Los resultados muestran el motivo (mismo cliente, misma sede, palabras en común, su búsqueda) y el origen (histórico importado de ROMAX / cotización terminada en el sistema).
- Verificado = una persona confirmó la línea (`commercial_quote_line_reviews`). Lo extraído o sugerido se rotula «por revisar».
- Partida con precio global → se agrega la global; sus subactividades incluidas aparecen en la especificación («La partida histórica incluía: …») y **no** se agregan como partidas. Alternativas y descripciones sueltas no se agregan. Tipo dudoso → se agrega marcado para revisar.
- Los precios y cantidades históricos se muestran como «antecedente histórico (no vigente)» y quedan solo en el origen (`source_reference.antecedent`). Nunca llegan a cantidad, precio de la partida ni cotización.
- El servidor valida el origen: la línea debe existir en la misma organización; una referencia a cotización terminada exige una decisión humana vigente.

## Cómo una cotización terminada pasa a ser referencia
No es automático ni «aprendizaje»: una persona (owner/admin/manager/quote_manager) decide, con motivo, en la pestaña Historial del análisis → «Usar como referencia futura».
- Solo versiones `approved` y no simulación (`romax_quote_reference_decide`).
- Cada decisión queda registrada (quién, cuándo, por qué) en `romax_quote_reference_decisions` (solo se agrega, nunca se edita). Se puede retirar; la cotización no cambia.
- Desde ese momento la búsqueda la ofrece con origen «Cotización terminada en el sistema» y sus precios también son antecedentes.

## Límites actuales
- La búsqueda es por palabras (no semántica); carga las 300 cotizaciones más recientes en el navegador.
- Las 25 cotizaciones históricas tienen 0 líneas revisadas: casi todo aparece «por revisar» hasta que se revise (pantalla existente).
- No lee adjuntos ni usa IA.

## Activación y reversión
Flag `VITE_ROMAX_HISTORY_REFERENCE_ENABLED` (apagada por defecto). La migración es aditiva (`20261223120000_…`). Reversión: `supabase/rollback/20261223120000_romax_historical_reference.sql` (borra las decisiones de referencia; los análisis guardados conservan sus partidas). Con la bandera apagada la pantalla usa v2 como hasta hoy.
