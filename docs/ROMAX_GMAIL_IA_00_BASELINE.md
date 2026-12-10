# GMAIL-IA-00 — Línea base 2026-12-10
Estado PARTIAL. Consulta read-only, ventana fija [2026-11-10 00:00, 2026-12-10 00:00) America/Lima. Gmail: after:1794286800 before:1796878800 -in:trash -in:spam -in:drafts. Ocho páginas, sin cursor restante, deduplicación por ID; segunda consulta reproduce total. No publicar identificadores ni textos reales.

| Métrica | Total |
|---|---:|
| Mensajes | 718 |
| Hilos únicos | 379 |
| SENT | 243 |
| Adjuntos (indicador del conector) | 479 |
| CATEGORY_PROMOTIONS | 28 |
| Hilos con mensajes promocionales | 28 |
| Asuntos recall/recuperar | 4 |
| Últimos 7 días: mensajes / hilos | 77 / 56 |
| Últimos 7 días sin etiqueta promotions (mensajes) | 71 |
| No SENT ni promotions con regex comercial en asunto/snippet | 206 |
| Promotions con regex comercial en asunto/snippet | 0 |

Categorías superpuestas, no son clasificaciones humanas ni resultados del motor productivo. La ventana de 7 días contiene 323 hilos menos; no implica oportunidades perdidas. No se inspeccionó spam ni papelera; evaluar muestra de spam en modo seguro, sin ejecutar enlaces/adjuntos. El conector devuelve extractos, no conversación íntegra. Los 206 son coincidencias regex aproximadas, no oportunidades ni recall/precision. No inferir que toda promoción es irrelevante.

## Benchmark pendiente
Etiquetar hilos y eventos comerciales independientemente, separar conjunto desarrollo y holdout por hilo/referencia para evitar fuga. Incluir solicitudes explícitas/implícitas, cotizadas, seguimientos, adjudicaciones, operaciones, ambiguos, promociones, spam y recuperación. Revisar cuerpo e historial autorizado; conciliar oportunidades actuales sin escribir. Ejecutar motor exacto sobre fixtures anonimizados, luego IA shadow solo con autorización. Medir TP/FP/FN, sensibilidad, precisión autónoma, tasa de alertas, duplicados, latencia, costo e intervalos; sin denominadores suficientes no declarar PASS. Conservar datos reales exclusivamente en entorno privado autorizado.

## Diseño derivado
Cursor incremental durable, reconciliación periódica, deduplicación tenant/thread/message, no backfill comercial automático, cambios de hilo disparan reclasificación. Contrato IA-01 debe separar intención, evidencia y acción; autenticación interna y permisos se verifican antes de activar scheduler. Gate IA-02 requiere aviso y aprobación del propietario. Sin API, secretos, migraciones ni cambios productivos en este incremento.

## CI
Consulta de workflows pull_request para commit inicial c8f998e92a593e3b1d8f6ce894cf4e35b39f500e devolvió cero runs; no equivale a PASS. Verificar checks y eventos adicionales. Vercel, cotejo exacto de fuente productiva, benchmark humano y spam pendientes.
