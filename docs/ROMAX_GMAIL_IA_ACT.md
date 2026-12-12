# GMAIL-IA-ACT — Plan de activación supervisada

**Estado:** plan documentado. **Nada está encendido** y preparar este plan no autoriza ningún paso. Cada etapa, y cada
cambio de secreto, variable, extensión, tarea o interruptor, requiere autorización expresa.

## 0. Punto de partida (12/12/2026)

- Migraciones de Gmail-IA aplicadas en Cloud; `romax-gmail-ai-worker` instalado y apagado; producción en `2761b85`.
- `ROMAX_GMAIL_AI_WORKER_ENABLED` y `ROMAX_GMAIL_AI_WORKER_SECRET` sin definir. `ROMAX_AI_ENABLED` y
  `ROMAX_AI_SHADOW_SEND_ENABLED` en `false`. `ROMAX_AI_SHADOW_ENABLED` sigue en `true` (quedó así tras el piloto).
- Sin filas en `romax_gmail_ai_settings`, sin tarea programada, sin Vault, sin `pg_net` (disponible: 0.20.4).
- Gmail conectado (solo lectura). ROMAX tiene **un único miembro activo**, el propietario.

### Reglas para todas las etapas

- **Sin historial:** la primera ejecución guarda la posición actual de Gmail y no importa nada anterior. Tras una pausa
  se continúa desde esa posición; si Gmail ya no la conserva, se recuperan como máximo 7 días.
- **Sin pilotos masivos:** la calidad se vigila con el uso real.
- **Presupuesto:** USD 1 diario y USD 10 mensual, reservados antes de cada llamada, en hora de Lima. El código no permite
  subirlos con un secreto. El gasto del piloto se lleva aparte.
- **Siguen en `false`:** `ROMAX_AI_SHADOW_SEND_ENABLED`, `ROMAX_AI_SMOKE_ENABLED` y, desde ACT-01, `ROMAX_AI_SHADOW_ENABLED`.
- **Parada general** (válida en cualquier etapa; efecto en la siguiente ejecución):

```sql
update public.romax_gmail_ai_settings
set sync_enabled=false, classification_enabled=false, auto_actions_enabled=false;
```

Si no basta: `ROMAX_GMAIL_AI_WORKER_ENABLED=false` y ejecutar `supabase/ops/gmail-ia-04/unschedule.sql`.

### Los tres destinos comerciales

| Destino | Cómo se verifica antes de activar | Cómo se verifica con correo real |
| --- | --- | --- |
| Oportunidad (crear o vincular) | CI sintético (`ai-engine`, `ai-policy`, SQL) | ACT-03: aparece como alerta `automation_disabled`. ACT-04: primera creación y primer vínculo revisados uno a uno |
| Por evaluar | CI sintético | ACT-03: resolver alertas (crear, vincular, descartar) |
| Excluido | CI sintético | ACT-03: revisar «Excluidos» a diario y recuperar al menos uno si hay error |

No se escriben datos de prueba en Cloud.

```sql
select action, reason, count(*) from public.romax_gmail_ai_decisions
where organization_id='<organización>' and created_at > now() - interval '24 hours'
group by 1,2 order by 1,2;
```

---

## ACT-01 — Secretos, autenticación del worker y bandeja visible

**Requisitos:** autorización para cambiar secretos de Supabase y una variable de Vercel, y para desplegar producción.

**Pasos**

1. El propietario genera el secreto en su equipo (queda en el portapapeles, no se muestra):
   ```powershell
   $b=[byte[]]::new(32); [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) | Set-Clipboard
   ```
2. Supabase → Edge Functions → Secrets: `ROMAX_GMAIL_AI_WORKER_SECRET` (pegar), `ROMAX_GMAIL_AI_WORKER_ENABLED=true`
   y `ROMAX_AI_SHADOW_ENABLED=false`. Guardar el secreto en el gestor de contraseñas.
3. El propietario ejecuta la prueba de autenticación (pide el secreto sin mostrarlo):
   ```powershell
   [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
   $u = 'https://hplchnsseylngjopgbtl.supabase.co/functions/v1/romax-gmail-ai-worker'
   $s = Read-Host 'Secreto del worker' -AsSecureString
   $p = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
   function Test-Worker($name, $headers, $method = 'Post') {
     try { $r = Invoke-WebRequest -UseBasicParsing -Uri $u -Method $method -Headers $headers; "$name -> $($r.StatusCode) $($r.Content)" }
     catch { "$name -> $([int]$_.Exception.Response.StatusCode)" }
   }
   Test-Worker 'valido' @{ 'x-romax-worker-secret' = $p }
   Test-Worker 'sin secreto' @{}
   Test-Worker 'secreto falso' @{ 'x-romax-worker-secret' = ('x' * 44) }
   Test-Worker 'con Origin' @{ 'x-romax-worker-secret' = $p; Origin = 'https://example.invalid' }
   Test-Worker 'GET' @{ 'x-romax-worker-secret' = $p } 'Get'
   Remove-Variable p, s
   ```
4. Vercel → variable de producción `VITE_ROMAX_AI_ALERTS_ENABLED=true` y **despliegue manual** (ver §6).
5. Decidir quién revisará la bandeja. Si es personal de ROMAX, darle cuenta con rol `manager` o `quote_manager`.

**Controles y PASS**

- `valido` → `200 {"skipped":"disabled"}` (autentica y no hace nada: interruptores apagados).
- `sin secreto` y `secreto falso` → `401`; `con Origin` → `403`; `GET` → `405`.
- La pestaña «Por evaluar» aparece, vacía y sin errores. La variable la muestra a todo el que puede ver solicitudes en
  cualquier organización proveedora; los datos los limita la base (propietario, administrador, gerente, cotizador).
- `romax_gmail_ai_runs`, `_queue`, `_usage` y `_cursors` siguen en 0.

**Parar si:** una petición inválida recibe `200`; la prueba válida devuelve algo distinto de `disabled`; aparecen filas.

**Rollback:** `ROMAX_GMAIL_AI_WORKER_ENABLED=false`; si el secreto pudo exponerse, sustituirlo. Quitar la variable de
Vercel y volver a desplegar (o promover el despliegue anterior).

---

## ACT-02 — Sincronización cada cinco minutos, sin Gemini

**Requisitos:** ACT-01 en PASS; autorización para instalar `pg_net`, crear dos secretos en Vault, programar la tarea y
encender `sync_enabled`. `ROMAX_AI_ENABLED` permanece en `false`.

**Pasos**

1. Comprobar en Google Cloud que la app OAuth no está en modo «Testing» (sus permisos caducan a los 7 días).
2. Supabase → Vault: `romax_gmail_worker_url` (URL de la función) y `romax_gmail_worker_secret` (el mismo de ACT-01).
   Los escribe el propietario.
3. Encender solo la sincronización:
   ```sql
   insert into public.romax_gmail_ai_settings (organization_id, sync_enabled) values ('<organización>', true)
   on conflict (organization_id) do update set sync_enabled = true;
   ```
4. Ejecutar `supabase/ops/gmail-ia-04/schedule.sql` (instala `pg_net` y crea la tarea `*/5`).
5. A los 10 minutos y luego a diario, ejecutar la consulta de salud (§5).

**Controles:** primera ejecución `ok` con `enqueued=0`; después solo encola correo nuevo;
`select count(*) from public.romax_gmail_ai_usage` = 0.

**PASS (observación de 7 días):** ≥ 99 % de ejecuciones `ok`; atraso máximo 10 minutos; ningún mensaje duplicado
(la cola tiene clave única); el propietario compara un día de la bandeja de Gmail con lo encolado y no falta ninguno;
0 filas de consumo de IA.

**Parar si:** hay alguna llamada a la IA; errores `google_authorization`, `not_connected` o `wrong_mailbox`; tres
ejecuciones seguidas fallidas; `gap_detected_at` con fecha; encolados que superan claramente el correo recibido.

**Rollback:** `sync_enabled=false`; `unschedule.sql`. Cursor y cola se conservan.

---

## ACT-03 — Clasificación supervisada, sin creación automática

### Condiciones previas (bloqueantes)

**A. Enmascarado operativo (`ACT-03a`, PR #189).** El worker instalado (`2761b85`) envía **asunto y cuerpo sin
enmascarar**: no se puede encender la clasificación con él. Requiere: #189 fusionado con autorización y el worker
redesplegado fijado a ese commit, comprobando la versión de prompt `gmail-ia-act03a-1` en la primera decisión.

El enmascarado son reglas. Límites residuales: nombres poco comunes sin contexto, direcciones sin número, razones
sociales (se conservan), datos escritos con palabras y formatos no previstos. No hay revisión humana antes del envío,
como sí la hubo en los 30 correos del piloto. Google conserva lo enviado 55 días; no hay retención cero.

**B. Permiso de ROMAX para el correo nuevo**, registrado con quién, cuándo y este alcance:

> ROMAX autoriza que One Facility lea en modo solo lectura el correo nuevo del buzón comercial y envíe a Google Gemini
> (servicio de pago) el asunto y el texto de las conversaciones, enmascarados, para clasificarlos. Google conserva
> entradas y respuestas 55 días para detectar abusos. One Facility guarda asunto, remitente, fecha y un extracto de las
> alertas y exclusiones. La autorización se puede retirar en cualquier momento.

El texto real y la firma se guardan fuera del repositorio.

**C. Retención:** hoy alertas y exclusiones no se purgan. ROMAX debe aceptar el plazo o pedir uno.

**D. Cola acumulada en ACT-02: retener, no cerrar.** No se marca como `done` en bloque: quedaría como atendido lo que
nadie comprobó. Justo antes de encender se **retiene** (sigue `pending`, el worker no la toma, y se puede liberar):

```sql
update public.romax_gmail_ai_queue set available_at='infinity'
where organization_id='<organización>' and state in ('pending','retry');
```

Se reconcilia después, según §8.

**Requisitos:** A–D resueltos; ACT-02 en PASS; facturación de Gemini activa; `ROMAX_AI_SHADOW_ENABLED=false`.

**Pasos**

1. Redesplegar el worker con el commit que incluye `ACT-03a` y aplicar D.
2. Secreto `ROMAX_AI_ENABLED=true`.
3. `update public.romax_gmail_ai_settings set classification_enabled=true where organization_id='<organización>';`
4. Revisar «Por evaluar» y «Excluidos» a diario; resolver todas las alertas.

**Controles:** `auto_actions_enabled=false` (la base de datos lo exige para crear o vincular); gasto diario (§5); consulta
de destinos (§0). **Las exclusiones sí son automáticas**: no borran nada en Gmail y se pueden recuperar.

**PASS (mínimo 14 días y 10 propuestas de crear o vincular revisadas):** 0 solicitudes reales halladas en «Excluidos» sin
recuperar ni explicar; 0 propuestas de oportunidad claramente erróneas; 0 oportunidades creadas por el sistema; gasto
dentro de los límites. Los umbrales los puede ajustar ROMAX antes de empezar.

**Parar si:** una solicitud real queda excluida; se detecta contenido que no debía enviarse; aparece una oportunidad creada
por el sistema; `classifier_paused` se repite o el gasto llega al 80 % del límite; nadie puede revisar la bandeja.

**Rollback:** `classification_enabled=false` y `ROMAX_AI_ENABLED=false`. La sincronización puede seguir. Lo ya enviado a
Google no se puede retirar.

---

## ACT-04 — Acciones comerciales automáticas

**Requisitos:** ACT-03 en PASS; **conformidad escrita de ROMAX**; cola retenida reconciliada (§8); bandeja sin alertas pendientes (una alerta abierta hace
que los mensajes nuevos de esa conversación sigan yendo a una persona); autorización expresa.

**Pasos**

1. Registrar la conformidad y los recuentos de oportunidades.
2. `update public.romax_gmail_ai_settings set auto_actions_enabled=true where organization_id='<organización>';`
3. Revisar el mismo día la primera creación y el primer vínculo; después, a diario durante 14 días.

```sql
select d.created_at, d.action, d.reason, d.intent, d.opportunity_id
from public.romax_gmail_ai_decisions d
where d.organization_id='<organización>' and d.action in ('create','link')
order by d.created_at desc limit 50;
```

**Controles:** solo crea con solicitud nueva, evidencia del propio mensaje, remitente autenticado y sin duplicado; un
vínculo no cambia estado, fechas ni precios. No reprocesa decisiones anteriores.

**PASS (14 días):** 0 duplicados, 0 oportunidades indebidas, 100 % con evidencia.

**Parar si:** una oportunidad indebida o duplicada, o un vínculo a la solicitud equivocada.

**Rollback:** `auto_actions_enabled=false` (vuelve a proponer alertas). Las oportunidades ya creadas no se borran solas:
se revisan y se marcan descartadas desde la aplicación.

---

## 5. Salud y alertas de sincronización

Consulta de solo lectura. Cualquier resultado distinto de `OK` o `APAGADA` requiere atención.

```sql
with o as (select '<organización>'::uuid as id),
s as (select coalesce(bool_or(sync_enabled),false) as sync from public.romax_gmail_ai_settings, o where organization_id=o.id),
r as (select
    max(finished_at) filter (where status in ('ok','partial')) as last_run,
    count(*) filter (where status in ('failed','abandoned') and started_at > now()-interval '1 hour') as failed_1h
  from public.romax_gmail_ai_runs, o where organization_id=o.id),
c as (select synced_at, gap_detected_at from public.romax_gmail_ai_cursors, o where organization_id=o.id),
q as (select count(*) filter (where state in ('pending','retry') and available_at < 'infinity') as waiting,
  count(*) filter (where available_at = 'infinity') as held, count(*) filter (where state='dead') as dead
  from public.romax_gmail_ai_queue, o where organization_id=o.id),
u as (select coalesce(sum(cost_usd),0) as usd_today from public.romax_gmail_ai_usage, o
  where organization_id=o.id and created_at >= date_trunc('day', now() at time zone 'America/Lima') at time zone 'America/Lima')
select case
    when not s.sync then 'APAGADA'
    when r.last_run is null or r.last_run < now()-interval '10 minutes' then 'ALERTA: sin ejecuciones en 10 minutos'
    when c.synced_at is null or c.synced_at < now()-interval '15 minutes' then 'ALERTA: sincronizacion atrasada'
    when r.failed_1h >= 3 then 'ALERTA: ejecuciones fallidas'
    when c.gap_detected_at > now()-interval '24 hours' then 'ALERTA: hueco sin recuperar'
    when q.dead > 0 then 'ALERTA: trabajos abandonados'
    when u.usd_today >= 0.8 then 'ALERTA: gasto diario cercano al limite'
    else 'OK' end as estado,
  r.last_run, c.synced_at, r.failed_1h, q.waiting, q.held, q.dead, u.usd_today
from o cross join s cross join r cross join q cross join u left join c on true;
```

Para errores que no llegan a la base (secreto incorrecto, función caída):
`select status, return_message, start_time from cron.job_run_details order by start_time desc limit 12;` y
`select status_code, error_msg, created from net._http_response order by created desc limit 12;`
(`pg_cron` puede marcar éxito aunque el worker rechace: manda la segunda).

**Límite:** la consulta no avisa sola. Durante ACT-02 la ejecuta el responsable a diario. Antes de ACT-04 conviene un
incremento pequeño con aviso en la bandeja (lee `romax_gmail_ai_runs`, ya visible para propietarios y administradores) y
decidir si además se quiere aviso por correo.

## 6. Vercel: por qué no despliega al fusionar

**Causa:** `vercel.json` tiene `git.deploymentEnabled["productization/mvp"] = false` (commit `65e9b57`, #182). Las ramas de
trabajo sí generan vistas previas. Los despliegues de producción del 12/12 se lanzaron a mano por la API de Vercel.

**No se modifica ahora.** Durante la activación, el despliegue manual sirve de control: tras cada fusión hay que lanzarlo
y comprobar que el commit en producción es el fusionado. Reactivarlo (quitar esa línea) es una decisión aparte.

El worker tampoco se despliega al fusionar: su punto de entrada está fijado al commit `2761b85` y cada cambio de su código
requiere redesplegarlo con el nuevo SHA.

## 7. Desarrollo en paralelo

Los periodos de observación **no detienen el desarrollo**: `ID-01` (identificar cliente, sede y contacto) y los módulos
siguientes avanzan durante ACT-02, ACT-03 y ACT-04 porque no cambian interruptores ni lo que decide el worker:

- rama y PR propios, pruebas sintéticas en CI;
- solo propone en `suggested_match`; una persona confirma y nunca se crean clientes;
- sin migración en Cloud ni redespliegue del worker sin autorización, y sin desplegarlo el día en que se encienda una etapa.

## 8. Reconciliación de correos atendidos a mano (`ACT-03b`, diseño; sin construir)

**Objetivo:** que cada correo retenido termine con un resultado, un responsable y una fecha, sin cierres en bloque.

| Resultado | Efecto en la cola | Exige |
| --- | --- | --- |
| Atendido, con oportunidad | `done` | Elegir la oportunidad de la misma organización |
| Atendido, sin oportunidad | `done` | Motivo |
| No comercial | `done` | Motivo |
| Pendiente: clasificar | se libera (`available_at=now()`) | Clasificación encendida; pasa por el flujo normal |
| Sin decidir | sigue retenido | — |

- **Registro:** tabla nueva de solo inserción (organización, elemento de cola, resultado, oportunidad, motivo, usuario,
  fecha). Una función única escribe el registro y cambia la cola en la misma transacción; roles: propietario,
  administrador, gerente y cotizador; aislamiento por organización.
- **Pantalla:** lista de retenidos agrupada por conversación. Remitente, asunto y fecha se leen de Gmail al abrirla (solo
  metadatos, sin cuerpo ni IA) y no se guardan. Si el correo ya no existe, se muestra así y se cierra con motivo.
- **Sugerencias, nunca cierres automáticos:** coincidencia exacta de conversación con `source_thread_id` de una
  oportunidad, o de una referencia en el asunto.
- **Duplicados:** un correo atendido a mano durante ACT-03 llega como alerta; se vincula a la oportunidad existente, no se
  crea otra. Antes de ACT-04 el recuento de retenidos debe ser 0.
- **Control:** `retenidos iniciales = cerrados con registro + liberados + aún retenidos`.
- **Pruebas:** CI sintético que confirme que un elemento retenido no lo toma `romax_gmail_ai_claim`, permisos,
  aislamiento y doble resolución simultánea. Necesita migración: autorización aparte para Cloud.

No bloquea ACT-03 (lo retenido puede esperar); sí bloquea ACT-04.
