# Canario ROMAX: un solo XLSX en producción

**No ejecutar sin las autorizaciones.** Ningún secreto va a GitHub, chat ni capturas. La clave `service_role` no se usa. **Nunca `supabase db push`.** Detalle: [ROMAX_LECTURA_AUTOMATICA.md](ROMAX_LECTURA_AUTOMATICA.md).

## Autorizaciones (propietario)
- [ ] A1 Operar en AWS de forma continua (~77 US$/mes; confirmar que el plan de la cuenta lo permite) y crear la instancia.
- [ ] A2 Aceptar `NoNewPrivileges=false` en `romax-box`.
- [ ] A3 Fusionar el PR y aplicar **solo** `20261230120000_romax_attachment_automation.sql` y su SQL de operador.
- [ ] A4 Activar cuentas de servicio, servicios de la EC2 y la organización.
- [ ] A5 Dos variables de Vercel Production y despliegue manual; mantener ausente o desactivado solo el cron de conservación de adjuntos. No modificar el cron de sincronización Gmail existente.
- [ ] A6 Elegir el XLSX (nombre y huella de 12 caracteres): ______

## Pasos (propietario u operador autorizado)
**1. Instancia** (consola AWS, us-east-2): Ubuntu 24.04, `m7i-flex.large`, gp3 40 GB **Encrypted**, SSH solo desde tu IP.
- [ ] Verificar en *Volumes*: `Encrypted = Yes`. Detener la instancia del ensayo (no borrarla).

**2. Instalar** (SSH desde tu PC; la llave no sale de ella):
```bash
git clone https://github.com/AlexisCasas/assetlink-connect-84223-8e482395.git romax && cd romax
git checkout <commit fusionado> && git rev-parse HEAD
sudo bash workers/romax-extraction/deploy/host_setup_podman.sh
# Con sudo a secas: el script se relanza como romax-box (Podman nunca corre como root). «sudo -u romax-box» falla.
sudo bash /opt/romax/workers/romax-extraction/deploy/build_reader_images.sh
d=workers/romax-extraction/deploy
sudo install -m 600 $d/scanner.permanent.env.example /etc/romax/scanner.env
sudo install -m 600 $d/worker.permanent.env.example /etc/romax/worker.env
sudo install -m 600 $d/box.env.example /etc/romax/box.env
id -u clamav; id -u romax-scan; id -u romax-work; id -u romax-box; getent group romax-av; getent group romax-link
```
- [ ] Salen 4 líneas `ROMAX_READER_IMAGE_*=sha256:…`; copiar solo esas cuatro a `box.env`. Verificar que `/var/lib/romax-box` pertenece a `romax-box:romax-link`. Ningún servicio ROMAX activo.

**3. Base** (editor SQL de Supabase, proyecto `hplchnsseylngjopgbtl`):
```sql
-- Consultar solo el cron de conservación de adjuntos. No tocar el cron de sincronización Gmail.
SELECT jobid, jobname, active FROM cron.job WHERE jobname = 'romax-gmail-attachments';
-- Si ese job existiera, desactivar únicamente ese job:
SELECT cron.alter_job(jobid, active := false) FROM cron.job
WHERE jobname = 'romax-gmail-attachments' AND active;
```
- [ ] Ejecutar el contenido completo del archivo de migración (solo ese) y después, en una transacción, el «SQL del operador» del documento principal con la organización ROMAX y una clave nueva (`openssl rand -hex 32` en la EC2).
- [ ] Verificar: `test_marker` vacía, `permanent_marker` = `hplchnsseylngjopgbtl`, una sola clave, una sola organización elegible, `policies` vacía.
- [ ] Desbloquear las 3 cuentas (roles `romax_scan_api`, `romax_work_api`, `romax_reader`) con contraseñas nuevas, desde Auth. Si el panel no permite fijarlas, el operador usa SQL y borra esa consulta del historial.

**4. Configurar y comprobar** (EC2): `sudoedit` de los tres `.env`: clave anon, correos, contraseñas, clave de firma, UID/GID del paso 2 y `ROMAX_ATTACHMENTS_ENABLED=true`.
```bash
base=/opt/romax/workers/romax-extraction
sudo systemctl start romax-clamd romax-box
sudo -u romax-work python3 -E -s -B $base/deploy/host_check.py read
sudo -u romax-scan python3 -E -s -B $base/deploy/host_check.py scan
for r in scanner:romax-scan worker:romax-work; do sudo systemd-run --pipe --wait -p User=${r#*:} -p EnvironmentFile=/etc/romax/${r%:*}.env /usr/bin/python3 -E -s -B $base/preflight.py ${r%:*}; done
sudo systemctl start romax-scan romax-work
```
- [ ] Todo `PASS` (si `clamd` falla, esperar a que termine `clamav-freshclam`). Sin trabajos nuevos en `journalctl -u romax-work`.

**5. Pantalla:** en Vercel Production, `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED=true` y `VITE_ROMAX_AUTOMATION_ENABLED=true`; desplegar el commit fusionado (la primera también muestra la importación documental).

## Límites del canario
- **No** desplegar `romax-gmail-attachment-worker`, **no** crear su cron ni sus secretos: no hay conservación automática.
- Nadie pulsa «conservar» en adjuntos nuevos mientras dure: encendida la lectura, un adjunto recibido después y conservado **sí** se leería.
- Los conservados antes de encender no se leen sin aprobación individual. La pantalla avisará que la conservación no corre: es lo esperado.

**6. Canario** (propietario, en One): abrir la solicitud del XLSX → **Encender** → **Leer este archivo** (solo ese; comprobar la huella de A6) → **Confirmar**.
- [ ] Constancia limpia, lectura y propuestas con evidencia; nada aprobado, guardado ni enviado.
- [ ] Exactamente una admisión y un trabajo nuevo:
```sql
SELECT origin, left(source_hash,12), admitted_at FROM romax_automation_private.admissions;
SELECT status, left(source_hash,12), created_at FROM romax_extract_private.jobs ORDER BY created_at DESC LIMIT 3;
```
- [ ] Otro usuario de otra organización no ve nada. Con `romax-clamd` detenido no se lee y aparece la alerta.

**7. Cierre:** revisar el resultado → **Apagar** → `sudo systemctl stop romax-work romax-scan romax-box romax-clamd`. El cron de conservación de adjuntos queda ausente o desactivado; el cron de sincronización Gmail existente no se cambia. Reactivar conservación automática requiere una decisión y autorización posteriores.

## Reversión inmediata
`SELECT romax_extract_private.stop_reading('canario');` → detener los servicios → quitar las dos variables y redesplegar el commit anterior. Deshacer la migración: sección «Reversión» del documento principal.
