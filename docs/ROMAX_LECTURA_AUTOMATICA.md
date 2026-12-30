# Lectura automática de adjuntos Gmail por organización

Estado: **código en revisión. Nada aplicado en producción: ni migración, ni funciones, ni variables, ni servicios.**

## Recorrido
1. Cada 5 minutos, `romax-gmail-attachment-worker` (función Edge) revisa hasta 10 solicitudes activas, registra los adjuntos y conserva en cuarentena los **recibidos desde que se encendió** (máximo 5 por solicitud y pasada, 25 MiB, 3 intentos por archivo).
2. El worker de la EC2 llama a `romax_svc_sweep()` cada 30 s. La base admite los archivos elegibles y encola **un** trabajo por archivo y huella.
3. ClamAV escanea; sin constancia limpia de firmas de menos de 48 h no se lee.
4. El lector aislado (Podman sin privilegios, sin red) extrae texto y propuestas. Una persona las revisa en One. Nada se aprueba, guarda ni envía solo.

Elegible: adjunto entrante de Gmail, PDF, XLSX, DOCX o TXT, de 1 byte a 10 MiB, sin restricción, en una solicitud no cotizada ni descartada. No hay OCR: imágenes y PDF escaneados no se leen.

## Dos llaves para encender
- **Operador (SQL):** hace elegible a la organización en `romax_automation_private.eligible_organizations`.
- **Propietario (pantalla):** «Encender» / «Apagar». Queda auditado en `policy_events`.

Apagada: no se descarga, no se encola, no se toma ni se escanea nada; un trabajo en curso no publica su resultado. Los archivos recibidos mientras estuvo apagada no se procesan solos. Un archivo anterior solo entra si el propietario pulsa «Leer este archivo», que envía su SHA-256; si no coincide, se rechaza. El operador habilita a la organización una vez. La activación del propietario permanece hasta que la apague en One o el operador retire la elegibilidad. Retirar la elegibilidad apaga la política: al volver a habilitar la organización, el propietario tiene que encenderla otra vez y lo recibido en el intervalo no se procesa solo. Los primeros 30 días son un período de observación; no apagan el servicio. Los archivos recibidos antes de activar quedan pendientes y no se incorporan automáticamente.

Parada total (SQL): `SELECT romax_extract_private.stop_reading('motivo');`

## Alertas
El panel avisa de: servicio de lectura sin señal (5 min), conservación sin señal (20 min) o con errores, trabajos detenidos, guardia de capacidad, memoria < 1 GiB, disco < 15 %, firmas > 36 h, cola de más de 30 min y propietario ya no válido. **No hay aviso por correo ni mensaje:** solo la pantalla y `journalctl`.

## Orden de despliegue (cada paso requiere aprobación)
Para la primera activación real, seguir [ROMAX_CANARIO_CHECKLIST.md](ROMAX_CANARIO_CHECKLIST.md). Se despliega y programa el worker de adjuntos; el cron normal de sincronización Gmail queda intacto.

1. Fusionar el PR.
2. Aplicar `supabase/migrations/20261230120000_romax_attachment_automation.sql`. No enciende nada.
3. Desplegar **solo** la función nueva `romax-gmail-attachment-worker`. No redesplegar `romax-gmail-connection` (la usa el cron de sincronización): los cambios en sus archivos compartidos son aditivos y la función nueva los empaqueta por su cuenta.
4. Secretos de funciones: `ROMAX_GMAIL_ATTACHMENT_AUTOMATION_ENABLED=true`, `ROMAX_GMAIL_ATTACHMENT_WORKER_SECRET` (≥ 32 caracteres, generado por el responsable), y confirmar `ROMAX_GMAIL_ATTACHMENT_DISCOVERY_ENABLED` y `..._QUARANTINE_ENABLED`.
5. Vercel, solo Production: `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED=true` y `VITE_ROMAX_AUTOMATION_ENABLED=true`. **Requiere build nuevo** y despliegue manual.
6. EC2 (ver abajo).
7. SQL del operador (ver abajo), programar la función y encender desde la pantalla.

### EC2
- Usar un volumen cifrado: la máquina guardará las contraseñas de los servicios y la clave de firma.
- Copiar el repositorio en el commit aprobado y ejecutar `sudo bash workers/romax-extraction/deploy/host_setup_podman.sh`. **No se ha ejecutado en ningún servidor.**
- El lector `romax-box.service` requiere `NoNewPrivileges=false` para que rootless Podman pueda usar `newuidmap`/`newgidmap`. Es una reducción deliberada de una protección del servicio; revisar y aprobar ese riesgo antes de arrancar cualquier servicio ROMAX.
- Las plantillas `deploy/scanner.permanent.env.example`, `deploy/worker.permanent.env.example` y `deploy/box.env.example` contienen solo marcadores y comienzan con `ROMAX_ATTACHMENTS_ENABLED=false`. Copiarlas a `/etc/romax/` y reemplazar todos los valores de ejemplo manualmente. No habilitar servicios con `CHANGE-ME`, IDs 0 ni image IDs de ceros.
- Para ambos servicios: `ROMAX_ENVIRONMENT=permanent`, `ROMAX_PERMANENT_PROJECT_REF=hplchnsseylngjopgbtl`; sin `ROMAX_TEST_PROJECT_REF`, `ROMAX_ALLOWED_HASHES_FILE` ni `service_role`. Solo la clave pública anon de producción.
- Construir los cuatro lectores, con `romax-box` detenido: `sudo bash /opt/romax/workers/romax-extraction/deploy/build_reader_images.sh`. El script se vuelve a ejecutar como `romax-box` en una unidad transitoria con el mismo usuario, grupo y directorios que el servicio. Solo descarga la imagen Python (resuelta a digest) y el paquete de PDF fijado por hash; los cuatro `podman build` van sin red.
- Copiar a `/etc/romax/box.env` las cuatro líneas `ROMAX_READER_IMAGE_*` impresas, con sus IDs `sha256:` completos, nunca tags. Para repetir el build: `sudo ROMAX_PYTHON_BASE_REF=docker.io/library/python@sha256:<digest> bash …/build_reader_images.sh`.
- Comprobación sin credenciales y con archivos sintéticos: `deploy/host_check.py read` como `romax-work` y `deploy/host_check.py scan` como `romax-scan`.
- Revisar UIDs/GIDs y umbrales de guardia según mediciones reales antes de quitar el interruptor apagado. El `NoNewPrivileges=false` del servicio box es parte de esa revisión.
- Mantener `ROMAX_ATTACHMENTS_ENABLED=false` durante la preparación. Solo después de aprobar explícitamente el canario, reemplazar todos los marcadores, poner el interruptor en `true` y ejecutar `preflight.py` (no arranca servicios ni imprime secretos). Iniciar `romax-clamd`, `romax-box`, `romax-scan` y `romax-work` requiere la aprobación de activación correspondiente.

### SQL del operador (con valores generados por el responsable, nunca en el repositorio)
```sql
-- Restos del ensayo: la marca de pruebas no debe estar en producción.
DELETE FROM romax_runtime_private.test_marker;
INSERT INTO romax_runtime_private.permanent_marker(project_ref) VALUES ('hplchnsseylngjopgbtl');
-- Clave de firma nueva; borrar la del ensayo.
DELETE FROM romax_scan_private.signing_keys;
INSERT INTO romax_scan_private.signing_keys(secret) VALUES (decode('<64 hexadecimales>','hex'));
INSERT INTO romax_automation_private.eligible_organizations(organization_id,reference) VALUES ('<organización ROMAX>','<aprobación y fecha>');
```
Las tres cuentas de servicio del ensayo están bloqueadas: hay que darles contraseña nueva y desbloquearlas desde el panel de Auth, con los roles `romax_scan_api`, `romax_work_api` y `romax_reader`.

Programar la conservación (el secreto se guarda antes en Vault con el nombre usado aquí):
```sql
SELECT cron.schedule('romax-gmail-attachments','*/5 * * * *', $$
  SELECT net.http_post(
    url := 'https://hplchnsseylngjopgbtl.supabase.co/functions/v1/romax-gmail-attachment-worker',
    headers := jsonb_build_object('x-romax-worker-secret',
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='romax_attachment_worker_secret')),
    timeout_milliseconds := 150000
  )
$$);
```

## Operación permanente en One
Se limita a una organización ROMAX habilitada por el operador. Su propietario enciende la lectura una vez desde One. Desde entonces, los adjuntos elegibles entrantes que queden vinculados a una oportunidad pasan automáticamente a cuarentena, antivirus y lectura aislada. Los que no puedan vincularse permanecen pendientes y no se procesan. Los archivos anteriores a la activación tampoco se procesan automáticamente. El propietario puede apagar la lectura desde One; el operador puede retirar la elegibilidad.

Durante los primeros 30 días, revisar los estados, propuestas, alertas, aislamiento entre organizaciones, recuperación tras reinicio y el cierre seguro cuando ClamAV falla. Al terminar la observación, la operación continúa mientras la organización siga habilitada y la EC2 permanezca activa. El cron de adjuntos es independiente; el cron normal de sincronización Gmail no cambia.

## Salud y costo
- **AWS Budgets:** presupuesto mensual de 90 US$ con avisos al 50 %, 80 % y 100 % de gasto real y al 100 % pronosticado. Si la cuenta usa créditos, el presupuesto debe contar el costo **antes** de créditos, o no avisará mientras el crédito se consume.
- **CloudWatch:** alarma sobre `StatusCheckFailed` de la instancia con aviso por SNS a un correo.
- **Workers:** el panel de One muestra las alertas. El operador puede comprobar las señales de vida en SQL (solo lectura):
```sql
SELECT service, seen_at, clock_timestamp()-seen_at AS antiguedad, detail
FROM romax_automation_private.heartbeats ORDER BY service;
```
`worker` debe tener menos de 5 minutos y `mail` menos de 20. **Pendiente:** ninguna alerta de los workers llega por correo.

## Pausa sin borrar evidencia
Apagar en One (o `stop_reading`), desactivar solo el cron `romax-gmail-attachments`, `sudo systemctl disable --now romax-work romax-scan romax-box romax-clamd` y **detener** (no terminar) la instancia. No ejecutar la reversión SQL ni borrar objetos de cuarentena. Detenida, la instancia deja de cobrar cómputo; el volumen se sigue cobrando.

## Reversión
1. Apagar en la pantalla o `stop_reading`.
2. `SELECT cron.unschedule('romax-gmail-attachments');` y quitar el secreto `..._AUTOMATION_ENABLED`.
3. En la EC2: `sudo systemctl disable --now romax-work romax-scan romax-box romax-clamd`; detener la instancia.
4. Vercel: quitar las dos variables y redesplegar el commit anterior.
5. Base: `supabase/rollback/20261230120000_romax_attachment_automation.sql`. Se niega si hay historial hasta aceptar con `SET romax.allow_automation_loss='yes';` (expórtalo antes). Trabajos, lecturas, constancias y archivos se conservan.
6. `DELETE FROM romax_runtime_private.permanent_marker;` ya no hace falta tras el paso 5 (la tabla se elimina).

## Riesgo `NoNewPrivileges=false` en `romax-box`
Es la única unidad sin esa protección: un fallo explotable en el lanzador podría ganar privilegios a través de un binario setuid del host (entre ellos `newuidmap`/`newgidmap`). `romax-clamd`, `romax-scan`, `romax-work` y los contenedores lectores la mantienen (`romax-clamd`, que abre los archivos, no usa además `ProtectSystem`). Mitiga: usuario dedicado sin shell ni grupo `docker`, `ProtectSystem=strict`, topes de memoria/CPU/tareas, lectores sin red, de solo lectura y sin capacidades, y una instancia dedicada a ROMAX sin rol IAM. Antes del primer arranque: aprobarlo (A2) y confirmar en el host que `systemctl show -p NoNewPrivileges romax-clamd romax-scan romax-work` devuelve `yes` en las tres.

## Costo de mantenerla encendida
Aproximado, todo el mes: instancia `m7i-flex.large` ~70 US$, IPv4 pública ~3,65 US$, disco 40 GB ~3,20 US$: **~77 US$/mes**, sin tráfico ni impuestos. Comprobar en la cuenta que el plan permita operar de forma continua.

## Sin verificar
- El modo permanente no se ha probado de punta a punta con ClamAV y contenedores reales: la base se probó en local, los servicios con pruebas unitarias; el canario será la primera ejecución completa.
- El script de la EC2, el build en Podman, los lectores y ClamAV se prueban en CI (job `host-package`, Ubuntu 24.04 desechable, archivos sintéticos). No se han ejecutado en un servidor propio.
- El umbral de memoria de la guardia (3000 MiB) es provisional.
