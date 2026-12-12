# GMAIL-IA-03F — Bandeja de excepciones comerciales y retroalimentación

**Estado:** construido, probado en CI y fusionado. Las migraciones se aplicaron en Cloud el 12/12/2026; **sigue sin activarse:** sin despliegues,
sin llamadas a Gemini y con la creación automática apagada.

## 1. Comportamiento confirmado por el responsable

| Correo | Destino final | Hoy, con la automatización apagada |
| --- | --- | --- |
| Solicitud clara de servicio | Crear la oportunidad (al autorizar la activación) | «Por evaluar» |
| Seguimiento claro | Vincular a la oportunidad existente (al autorizar) | «Por evaluar» |
| Ambiguo | Persona | «Por evaluar» |
| Publicidad, spam o sin relación comercial | Fuera de la bandeja habitual; nunca se borra de Gmail | Excluido si el correo es masivo y sin pedido; si no, «Probablemente irrelevantes» |

## 2. Qué se construyó

- **Pestaña «Por evaluar»** en Oportunidades (`AiAlertsPanel.tsx`), tras `VITE_ROMAX_AI_ALERTS_ENABLED`, apagada por defecto.
  Muestra asunto, remitente, fecha, evidencia, motivo, clasificación propuesta y extracto. Permite crear, vincular o descartar.
- **Migración `20261212120000_romax_commercial_alert_resolution.sql`:**
  - reutiliza `romax_gmail_ai_alerts`, a la que añade asunto, remitente, fecha y extracto del mensaje que la originó;
  - `romax_gmail_ai_alert_resolutions`: una decisión por alerta, inmutable, con acción, clasificación original y corregida,
    motivo, responsable y fecha. La clasificación de Gemini sigue intacta en `romax_gmail_ai_decisions`;
  - `romax_commercial_alert_resolve`: única vía de escritura para una persona (`owner`, `admin`, `manager`, `quote_manager`
    de una proveedora activa). Es `SECURITY DEFINER` a propósito: el cliente no tiene permisos de escritura en las tablas,
    y la función comprueba sesión, rol, organización y estado;
  - idempotencia y simultaneidad: usa el mismo candado que el motor. Repetir la misma decisión no cambia nada;
    una segunda persona recibe «ya resuelta»; nunca se crea una segunda oportunidad para la misma conversación;
  - una conversación vinculada por una persona queda vinculada: sus siguientes mensajes se reconocen como seguimiento.
- El motor de decisiones no cambia de criterio. `romax_gmail_ai_apply` pasa a envolver al original solo para guardar los datos del mensaje.

Creada desde la bandeja, la oportunidad queda como `new` y `unmatched` (sin cliente), igual que las demás.

## 3. Ajustes de política para el incremento de automatización (documentados, sin implementar)

1. **Exclusión de irrelevantes.** Hoy el motor solo excluye correo masivo sin pedido; el resto de publicidad, spam u «otros»
   genera una alerta `unverified_exclusion`. Para cumplir el comportamiento confirmado: registrar `exclude` cuando la
   intención sea `promotion`, `spam` u `other`, no haya señal de pedido ni coincidencia con una oportunidad.
   Antes de hacerlo hace falta una vista de excluidos, para poder revisarlos. `operational` sigue yendo a una persona.
2. **Evidencia de pedido.** La regla del servidor no reconoce «cotizando» ni «Cotización - …»; en el piloto dos solicitudes
   reales habrían quedado en alerta.
3. **Instrucciones de Gemini** (nueva versión): recordatorio o urgencia de un pedido anterior es `follow_up`; avisos automáticos
   de herramientas o de suscripciones son `other`; indicar en cada mensaje si fue enviado o recibido.
4. **Activación gradual.** `auto_actions_enabled` sigue apagado. Antes de encenderlo, revisar las correcciones registradas:

```sql
select original_intent, corrected_intent, action, count(*)
from public.romax_gmail_ai_alert_resolutions group by 1,2,3 order by 4 desc;
```

## 4. Pruebas

Datos sintéticos; CI `ROMAX GMAIL-IA integral QA`.

- `supabase/qa/gmail-ia-03f/test.sql`: permisos, aislamiento entre organizaciones, validaciones, idempotencia, auditoría, seguimiento posterior.
- `supabase/qa/gmail-ia-03f/concurrency.sh`: dos personas resolviendo la misma alerta a la vez.
- `supabase/qa/gmail-ia-03f/rollback.sql`: revierte la migración; se niega si ya hay decisiones humanas.
- `tests/ui/ai-alerts.test.tsx`: pantalla (motivo obligatorio, doble envío, irrelevantes, errores).

## 5. QA funcional

No puede hacerse todavía en producción: no hay quien genere alertas.
Requiere, con autorización expresa para cada paso:

1. Migraciones `20261211190000` y `20261212120000`: ya aplicadas en Cloud.
2. Activar `VITE_ROMAX_AI_ALERTS_ENABLED=true` y volver a desplegar.
3. Desplegar el worker y la clasificación (`GMAIL-IA-04`), que implica llamadas a Gemini.

Con alertas reales, comprobar:

| # | Paso | Resultado esperado |
| --- | --- | --- |
| 1 | Abrir Oportunidades → «Por evaluar» | Lista con asunto, remitente, fecha, propuesta, motivo y evidencia |
| 2 | «Crear oportunidad» sin motivo | Pide el motivo y no guarda |
| 3 | Crear con motivo | «Decisión registrada»; aparece una sola oportunidad en «Solicitudes registradas» |
| 4 | Vincular otra alerta a esa oportunidad | No se crea ninguna nueva; la alerta sale de la lista |
| 5 | Descartar una alerta | Sale de la lista; el correo sigue igual en Gmail |
| 6 | «Probablemente irrelevantes» | La publicidad aparece ahí y no en la lista principal |
| 7 | Resolver la misma alerta desde dos ventanas | La segunda avisa que ya se resolvió |
| 8 | Entrar con otra organización | No ve ninguna de estas alertas |

## 6. Límites conocidos

- Las alertas por reintentos agotados no tienen asunto ni remitente (nunca se leyó el mensaje).
- Se muestran las 100 alertas pendientes más recientes.
- Para vincular se elige en una lista de oportunidades no descartadas, con las posibles coincidencias primero.
- No hay vista de decisiones ya tomadas ni de correos excluidos automáticamente.
