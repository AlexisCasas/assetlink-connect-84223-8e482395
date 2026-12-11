# ROMAX GMAIL-IA-01C — Motor de acciones comerciales

Continúa `ROMAX_GMAIL_IA_00_PLAN.md` (PR #161). Depende de IA-01A (PR #162) e IA-01B (PR #163).

## Objetivo

Convertir la decisión del clasificador en un efecto comercial seguro, atómico y auditable. No hay proveedor de IA conectado, ningún punto de entrada invoca el motor y nada se ha aplicado en Cloud.

## Decisiones funcionales cubiertas

D02, D03, D04, D05, D06, D08, D09, D10 y D12. El motor no escribe en Gmail, no cambia estados, fechas ni precios de oportunidades y no emite cotizaciones.

## Diseño

1. `ai-engine.ts` arma el contexto de servidor (evidencia independiente del modelo, referencias SC/RMX, spam, recall, remitente interno, fechas contradictorias), consulta la política de IA-01A y envía **una** decisión.
2. `romax_gmail_ai_apply` vuelve a comprobar lease, organización, buzón conectado, feature flag, coincidencia y duplicados, aplica el efecto y cierra el trabajo de cola **en la misma transacción**. Solo puede hacer la decisión más conservadora.

| Acción | Efecto |
| --- | --- |
| create | Oportunidad Gmail `new`, sin cliente asignado, `created_by` nulo, más decisión auditada. |
| link | Solo registra el evento contra la oportunidad existente. No la modifica. |
| alert | Alerta pendiente (una por conversación) con motivo y extractos de hasta 300 caracteres. |
| exclude | Solo decisión auditada. |
| retry | Reintento con backoff y código de error; tras 5 intentos, dead-letter. |
| noop | Trabajo ya completado: sin efectos. |

Coincidencia: únicamente identificadores exactos (conversación Gmail, referencia SC/RMX en revisiones, decisiones previas o asunto). Dos oportunidades, o varias referencias sin resolver, generan alerta. Una solicitud sin referencia con el mismo remitente y asunto en ±30 días genera `possible_duplicate`.

Concurrencia: bloqueo transaccional por organización, `FOR UPDATE` del trabajo, índices únicos existentes y `unique (organization_id, message_id)` en decisiones.

Feature flag: `romax_gmail_ai_settings.auto_actions_enabled`; sin fila equivale a apagado y `service_role` no puede modificarlo.

Dead-letter: `romax_gmail_ai_requeue` exige un owner o admin activo y registra la recuperación.

## Archivos

- `supabase/functions/romax-gmail-connection/ai-engine.ts` y `ai-engine.test.ts`
- `supabase/qa/gmail-ia-01c/actions.sql`, `test.sql`, `concurrency.sh`
- `.github/workflows/romax-gmail-ia-actions.yml`

## Migraciones

Ninguna oficial. `actions.sql` es un candidato; la migración oficial corresponde a IA-01E.

## Pruebas

CI `ROMAX GMAIL-IA-01C`: motor en Deno; esquema completo en Supabase desechable con candidatos instalados; pgTAP completo; invariantes SQL; carreras con conexiones independientes (enqueue, claim, lease vencido, mismo trabajo, misma referencia, importación manual contra motor).

El resultado vigente se consulta en los checks del PR.

## Riesgos y pendientes

- Las reglas de evidencia comercial no están medidas contra el benchmark (IA-00 sigue PARTIAL). Lo que no reconocen termina en alerta, no en descarte.
- La coordinación operativa sin señales de envío masivo genera alerta; puede producir ruido y debe medirse en IA-03.
- La resolución humana de alertas es parte de IA-05/IA-06.
- El adaptador real (Gmail, base y proveedor), la autenticación del worker y el cursor durable no existen todavía.

## Rollback

No hay nada desplegado: basta cerrar el PR. En entornos desechables, eliminar las funciones `romax_gmail_ai_*` y las tablas `romax_gmail_ai_*`.

## Siguiente paso

IA-01D: seguridad y trazabilidad.
