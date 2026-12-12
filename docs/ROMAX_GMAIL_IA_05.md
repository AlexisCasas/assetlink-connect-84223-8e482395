# GMAIL-IA-05 — Filtro comercial y preparación de la automatización

**Estado:** construido y probado en CI con datos sintéticos. **Nada se ha activado:** la migración de este incremento
no está en Cloud, el worker no está desplegado, no hay tarea programada y no se llamó a Gemini.

## 1. Los tres destinos

| Destino | Cuándo | Efecto |
| --- | --- | --- |
| **Oportunidad** | Solicitud clara, remitente autenticado, evidencia verificable y señal comercial del servidor | Se crea (solo con `auto_actions_enabled`; apagado queda como alerta) |
| **Vínculo** | Seguimiento, reajuste, plazo o adjudicación con una única coincidencia y remitente vinculado | Se vincula a la existente, sin cambiar estado, fechas ni precios |
| **Por evaluar** | Ambiguo, contradictorio, sin autenticación, duplicado posible, interno sin coincidencia | Decide una persona |
| **Excluido** | Sin señal de solicitud, la IA ve publicidad, spam o algo ajeno, **y** el servidor lo corrobora | Sale de la bandeja; queda en el historial «Excluidos» |

Corroboración del servidor (basta una): encabezado de lista (`List-Unsubscribe`), remitente automático
(`no-reply`, `notificaciones`, `boletin`…), texto de oferta de proveedor («le ofrecemos», «somos proveedores»,
«nuestro catálogo»…) o dos descartes humanos previos del mismo remitente. Sin corroboración, el correo va a
«Probablemente irrelevantes», no a la lista principal. La etiqueta de promociones de Gmail por sí sola no basta.

Nunca se excluye sin una persona: un correo con señal de solicitud, uno propio de ROMAX, uno de una conversación o
referencia de una oportunidad, o de un remitente tratado antes como comercial.
Los avisos de ejecución o envío de cotización (`operational`, `quoted`) se excluyen solo con esa misma corroboración.

**Las exclusiones ocurren al encender la clasificación**, aunque las acciones automáticas sigan apagadas
(igual que en IA-04). No borran, archivan ni etiquetan nada en Gmail.

## 2. Reconocimiento de solicitudes

A las señales anteriores se suman: «estamos / venimos cotizando», asunto o línea que empieza por «Cotización -», «Cotización:»
o «Cotización N°», «visita técnica» y requerimientos de mantenimiento. La señal no crea nada por sí sola: la IA debe
clasificar el correo como solicitud.

## 3. Instrucciones de Gemini (`gmail-ia-05-1`)

- Cada mensaje de la conversación llega marcado como recibido o enviado, y si es automático.
- Un mensaje enviado nunca es una solicitud nueva; un recordatorio es seguimiento.
- Ofertas de proveedores son publicidad; las notificaciones automáticas ajenas son «sin relación», salvo que
  traigan una invitación de un cliente a cotizar.
- La versión de las instrucciones queda en cada decisión (`proveedor/modelo@gmail-ia-05-1`).

No se evaluaron con Gemini: la calidad se vigila con el uso supervisado. Las cifras del piloto (`gmail-ia-03a-1`)
corresponden a las instrucciones anteriores.

## 4. Correcciones humanas

No hay entrenamiento ni aprendizaje inmediato. Se usan de dos formas:

1. **Regla fija por remitente exacto**, dentro de la organización (`romax_gmail_ai_sender_feedback`):
   - *comercial* (bloquea la exclusión): se creó o vinculó desde una alerta suya, tiene una oportunidad o se recuperó un correo suyo;
   - *no comercial* (corrobora la exclusión): dos descartes como publicidad, spam o ajeno, y nada comercial.
2. **Revisión de instrucciones**, a mano, con esta consulta de solo lectura:

```sql
select r.created_at, r.original_intent, r.corrected_intent, r.original_reason, r.action, r.reason
from public.romax_gmail_ai_alert_resolutions r
where r.organization_id = '<organización>' and r.original_intent is distinct from r.corrected_intent
order by r.created_at desc;
```

## 5. Historial y recuperación

Pestaña «Por evaluar» → «Excluidos» (propietarios, administradores, gerentes y responsables de cotización).
«Recuperar» crea una alerta pendiente, que se resuelve como cualquier otra; repetirlo no duplica.
Se guardan asunto, remitente, fecha y un extracto de hasta 500 caracteres. Hoy no se purga automáticamente.

## 6. Configuración del worker

Los valores van solo en los secretos de Supabase o en Vault; nunca en el repositorio, el chat o los registros.

| Dónde | Nombre | Para |
| --- | --- | --- |
| Secreto | `ROMAX_GMAIL_AI_WORKER_ENABLED`, `ROMAX_GMAIL_AI_WORKER_SECRET` (32+), `ROMAX_GMAIL_ORGANIZATION_ID` | Acceso al worker |
| Secreto | `ROMAX_GMAIL_EXPECTED_EMAIL`, `ROMAX_GMAIL_CLIENT_ID`, `ROMAX_GMAIL_CLIENT_SECRET`, `ROMAX_GMAIL_ENCRYPTION_KEY` | Gmail de solo lectura |
| Secreto | `ROMAX_AI_*` (ver `ai-gemini.ts`); `ROMAX_AI_ENABLED` sigue en `false` | Clasificación |
| Vault | `romax_gmail_worker_url`, `romax_gmail_worker_secret` | Tarea cada 5 minutos |

El tope efectivo sigue en USD 1 diario y USD 10 mensual.

## 7. Orden de activación (cada paso con autorización)

El procedimiento vigente es [GMAIL-IA-ACT](ROMAX_GMAIL_IA_ACT.md). El worker instalado **no** enmascara; ver `ACT-03a`.

1. Aplicar en Cloud `20261212200000` **antes** de desplegar el worker de esta versión.
2. Seguir `docs/ROMAX_GMAIL_IA_04.md` (secretos, despliegue sin verificación de JWT, `sync_enabled`, programación).
3. Encender `classification_enabled` con `ROMAX_AI_ENABLED=true`. Con `auto_actions_enabled` apagado, revisar
   «Por evaluar» y «Excluidos» a diario.
4. Encender `auto_actions_enabled` cuando ROMAX confirme que las propuestas y exclusiones son correctas.

## 8. Rollback

- Detener: `update public.romax_gmail_ai_settings set classification_enabled=false, auto_actions_enabled=false;`
- Quitar el esquema: desplegar antes el worker anterior y ejecutar `supabase/qa/gmail-ia-05/rollback.sql`
  (antes que los de 04, 03F y 01E). Se niega si ya hay correos recuperados por una persona.

## 9. Pruebas (sintéticas)

`ai-engine.test.ts` y `ai-policy.test.ts` (tres destinos y contradicciones), `gmail-ia-05/test.sql` (historial,
recuperación, permisos, aislamiento, reglas por remitente), `ai-alerts.test.tsx` (pantalla), `ai-worker.test.ts` y
`gmail-ia-02a` (presupuesto), y las regresiones anteriores.

## Cierre en producción (12/12/2026)

- Migración aplicada en Cloud: `20261212200000` → `20261212162648`.
- `romax-gmail-ai-worker` instalado (versión 1, `verify_jwt=false`) y apagado. Su punto de entrada importa el código desde el commit `2761b85`, fijado por SHA.
- `ROMAX_GMAIL_AI_WORKER_ENABLED` y `ROMAX_GMAIL_AI_WORKER_SECRET` siguen sin definir; hay que configurarlos solo al activar.
- Vercel producción en `2761b85`. Cron, sincronización, clasificación y acciones automáticas siguen apagados.
