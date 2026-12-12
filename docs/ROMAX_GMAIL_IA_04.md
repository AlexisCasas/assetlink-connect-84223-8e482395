# GMAIL-IA-04 — Sincronización incremental de Gmail cada 5 minutos

**Estado:** fusionado; la migración está en Cloud como `20261212161324`. **Sin activar:**
el worker no está desplegado, no hay tarea programada, no se cambió ningún secreto y no se llamó a Gemini.

## 1. Qué se reutiliza y qué se añade

| Pieza | Situación |
| --- | --- |
| Conexión Gmail de solo lectura, cursor, paginación y recuperación por fecha (`ai-sync.ts`) | Ya existía; sin cambios |
| Cola con arriendos, reintentos y estado `dead` (`romax_gmail_ai_queue`) | Ya existía; sin cambios |
| Reserva de presupuesto (`romax_gmail_ai_reserve`) | Ya existía; el worker ahora limita a USD 1 diario y USD 10 mensual aunque un secreto indique más |
| Worker `romax-gmail-ai-worker` | Respeta los interruptores, toma un turno exclusivo y registra cada ejecución |
| Migración `20261212180000_romax_gmail_ia_sync_control.sql` | Nueva: dos interruptores, tabla `romax_gmail_ai_runs` y dos funciones de servidor |
| `supabase/ops/gmail-ia-04/` | Nuevo: programar y desprogramar; se ejecutan a mano, no son migraciones |

## 2. Interruptores

Los tres viven en `romax_gmail_ai_settings`, por organización, **apagados por defecto** (sin fila = todo apagado).
Se cambian con SQL por el responsable; el servidor solo puede leerlos.

| Interruptor | Apagado | Encendido | Además exige |
| --- | --- | --- | --- |
| `sync_enabled` | No se lee correo nuevo | Los mensajes nuevos entran a la cola | `ROMAX_GMAIL_AI_WORKER_ENABLED=true` |
| `classification_enabled` | No se llama a la IA; la cola espera | Se clasifican los trabajos pendientes | `ROMAX_AI_ENABLED=true` y configuración completa del proveedor |
| `auto_actions_enabled` | Las propuestas de crear o vincular quedan como alerta | Se crean y vinculan oportunidades | Autorización expresa (`GMAIL-IA-05`) |

- `ROMAX_GMAIL_AI_WORKER_ENABLED` es el apagado general del worker.
- Con sincronización y clasificación apagadas, el worker no contacta a Google ni a la IA y no escribe nada.
- Las exclusiones (spam y publicidad comprobada) las registra la clasificación aunque las acciones estén apagadas.
  No borran ni modifican nada en Gmail.
- El enrutamiento no cambia: solicitudes claras, directas; ambiguas, a «Por evaluar»; irrelevantes, fuera de la bandeja comercial.

## 3. Interrupciones y ejecuciones simultáneas

| Situación | Comportamiento |
| --- | --- |
| Dos invocaciones a la vez | La segunda responde `already_running` y no hace nada |
| El worker muere a mitad | Su turno vence a los 4 minutos; la siguiente ejecución lo marca `abandoned` y continúa |
| Gmail falla en una página | Las páginas anteriores ya están en la cola; se reanuda desde la página pendiente |
| Muere durante una clasificación | El trabajo vuelve a tomarse al vencer su arriendo de 2 minutos; a los 5 intentos pasa a `dead` y genera alerta |
| Cursor de Gmail vencido (404) | Recupera por fecha desde una hora antes de la última sincronización, máximo 7 días; si no alcanza, registra `gap=true` |
| Historial repetido o ejecución rezagada | La cola admite cada mensaje una sola vez y el cursor tiene versión: no hay duplicados |
| Límite de presupuesto o proveedor caído | La clasificación se detiene sin consumir intentos; la sincronización sigue |

## 4. Registro

`romax_gmail_ai_runs` guarda inicio, fin, estado (`ok`, `partial`, `failed`, `abandoned`), un código corto
(`gmail_429`, `gmail_reconnect`, `classifier_paused`, …) y contadores. No guarda asuntos, direcciones, cuerpos,
identificadores de Gmail ni credenciales. La ven propietarios y administradores de la organización; se conserva 30 días.

Salud de las últimas 24 horas y último éxito (solo lectura):

```sql
select status, code, count(*), max(started_at) as last_seen
from public.romax_gmail_ai_runs
where started_at > now() - interval '24 hours'
group by 1, 2 order by 1, 2;

select organization_id, max(finished_at) as last_ok, now() - max(finished_at) as lag
from public.romax_gmail_ai_runs where status = 'ok' group by 1;
```

Los errores que impiden llegar a la base (secreto incorrecto, función no desplegada) no dejan fila: se ven como
atraso creciente en la segunda consulta y en `cron.job_run_details` / `net._http_response`.
**Pendiente:** un aviso automático cuando la sincronización se detenga; hoy hay que consultarlo.

## 5. Activación (cada paso requiere autorización)

El procedimiento vigente, con controles y rollback, es [GMAIL-IA-ACT](ROMAX_GMAIL_IA_ACT.md).

1. Migración `20261212180000`: ya aplicada. Antes de desplegar, seguir también `docs/ROMAX_GMAIL_IA_05.md`.
2. Definir en los secretos de la función: `ROMAX_GMAIL_AI_WORKER_SECRET` (32 caracteres o más),
   `ROMAX_GMAIL_AI_WORKER_ENABLED=true` y `ROMAX_GMAIL_ORGANIZATION_ID`; comprobar que existen los de Gmail.
3. Desplegar `romax-gmail-ai-worker` **sin verificación de JWT** (`--no-verify-jwt`): se autentica con su propio secreto.
   `config.toml` no se modificó; hay que repetir la opción en cada despliegue o autorizar añadirla.
4. Encender solo la sincronización:
   ```sql
   insert into public.romax_gmail_ai_settings (organization_id, sync_enabled) values ('<organización>', true)
   on conflict (organization_id) do update set sync_enabled = true;
   ```
5. Guardar en Vault `romax_gmail_worker_url` y `romax_gmail_worker_secret` (mismo valor del paso 2) y ejecutar
   `supabase/ops/gmail-ia-04/schedule.sql`. Instala `pg_net` y crea la tarea `*/5`.
6. Observar: la primera ejecución parte de «ahora» (sin importar histórico); las siguientes encolan lo nuevo.
7. Más adelante, por separado: `classification_enabled = true` junto con `ROMAX_AI_ENABLED=true` (implica llamadas a Gemini).
   Ese secreto lo lee toda la configuración de IA de ROMAX, no solo el worker.

**Aceptación:** 7 días con 99 % o más de ejecuciones `ok`, atraso máximo de 10 minutos y ningún mensaje duplicado o perdido.

## 6. Rollback

De menor a mayor, detenerse donde baste:

1. **Pausar:** `update public.romax_gmail_ai_settings set sync_enabled=false, classification_enabled=false, auto_actions_enabled=false;`
   Efecto en la siguiente ejecución.
2. **Desprogramar:** ejecutar `supabase/ops/gmail-ia-04/unschedule.sql`.
3. **Apagar la función:** `ROMAX_GMAIL_AI_WORKER_ENABLED=false`.
4. **Quitar el esquema:** `supabase/qa/gmail-ia-04/rollback.sql` (borra el historial de ejecuciones y los dos interruptores).
   Antes, apagar la función: el worker de esta versión no opera sin esas columnas. Cursor, cola, alertas y oportunidades se conservan.

Reanudar tras una pausa es seguro: se continúa desde el cursor; si venció, se recupera hasta 7 días.

## 7. Pruebas (todas sintéticas)

| Prueba | Cubre |
| --- | --- |
| `ai-worker.test.ts` | Interruptores independientes, turno ocupado, registro de fallos, tope de presupuesto |
| `ai-sync.test.ts`, `gmail-ia-01f/e2e.test.ts` | Página fallida y reanudación, historial vencido, repetición, dos invocaciones |
| `gmail-ia-04/test.sql` | Valores por defecto, permisos, turno exclusivo, ejecución abandonada, retención |
| `gmail-ia-04/schedule.sh` | Programación sin secretos rechazada, sin duplicar, sin secretos en la tarea, desprogramar |
