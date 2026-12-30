# Piloto ROMAX en One: automatización de adjuntos durante 30 días

**No ejecutar sin las autorizaciones.** Ningún secreto va a GitHub, chat ni capturas. No usar `service_role`. **Nunca `supabase db push`.** Alcance: una organización ROMAX; adjuntos Gmail entrantes elegibles desde que el propietario enciende la lectura; revisión humana en One. Los históricos no entran solos.

## Autorizaciones (propietario)
- [ ] A1 Ejecutar un piloto de 30 días con el plan Gratis y créditos disponibles; estimado EC2 ~US$77 por mes. Confirmar saldo y elegibilidad antes de iniciar.
- [ ] A2 Aceptar `NoNewPrivileges=false` en `romax-box`.
- [ ] A3 Fusionar el PR y aplicar solo `20261230120000_romax_attachment_automation.sql` más su SQL de operador.
- [ ] A4 Activar las cuentas de servicio y los servicios de la EC2.
- [ ] A5 Desplegar la función de conservación de adjuntos y activar únicamente su cron; mantener intacto el cron de sincronización Gmail existente.
- [ ] A6 Identificar la organización ROMAX exacta. La elegibilidad vence automáticamente a los 30 días.

## Preparación (propietario u operador autorizado)
**1. Instancia** (AWS, us-east-2): Ubuntu 24.04, `m7i-flex.large`, gp3 de 40 GB con cifrado activado, SSH limitado a tu IP.
- [ ] Verificar en *Volumes*: `Encrypted = Yes`. Detener la instancia del ensayo; no borrarla.

**2. Instalar** (SSH desde tu PC; la llave no sale de ella):
```bash
git clone https://github.com/AlexisCasas/assetlink-connect-84223-8e482395.git romax && cd romax
git checkout <commit fusionado> && git rev-parse HEAD
sudo bash workers/romax-extraction/deploy/host_setup_podman.sh
sudo bash /opt/romax/workers/romax-extraction/deploy/build_reader_images.sh
d=workers/romax-extraction/deploy
sudo install -m 600 $d/scanner.permanent.env.example /etc/romax/scanner.env
sudo install -m 600 $d/worker.permanent.env.example /etc/romax/worker.env
sudo install -m 600 $d/box.env.example /etc/romax/box.env
id -u clamav; id -u romax-scan; id -u romax-work; id -u romax-box
getent group romax-av; getent group romax-link
```
- [ ] Copiar solo las cuatro líneas `ROMAX_READER_IMAGE_*` al `box.env`. Verificar `/var/lib/romax-box` como `romax-box:romax-link`. Ningún servicio ROMAX activo.

**3. Base de producción** (proyecto `hplchnsseylngjopgbtl`):
Primero consultar solo el cron de conservación ROMAX. No pausar ni cambiar otros trabajos Gmail:
```sql
SELECT jobid,jobname,active FROM cron.job WHERE jobname='romax-gmail-attachments';
-- Si existe un job anterior, desactivar solo este:
SELECT cron.alter_job(jobid,active:=false) FROM cron.job
WHERE jobname='romax-gmail-attachments' AND active;
```
- [ ] Aplicar el contenido completo de la migración nueva y ningún otro archivo de migración.
- [ ] Ejecutar el SQL de operador del documento principal con `expires_at = clock_timestamp() + interval '30 days'` para la organización ROMAX elegida y una clave de firma nueva.
- [ ] Verificar marca permanente, una sola clave, exactamente una organización elegible con vencimiento y ninguna política encendida.
- [ ] Renovar y desbloquear las cuentas de servicio con sus roles correspondientes.

**4. Configurar EC2**: completar los tres `.env` con la clave anon, usuarios, contraseñas nuevas, clave de firma, UID/GID e IDs de imagen. Mantener `ROMAX_ATTACHMENTS_ENABLED=false` mientras se preparan credenciales; antes del preflight autorizado, ponerlo en `true`.
```bash
base=/opt/romax/workers/romax-extraction
sudo systemctl start romax-clamd romax-box
sudo -u romax-work python3 -E -s -B $base/deploy/host_check.py read
sudo -u romax-scan python3 -E -s -B $base/deploy/host_check.py scan
for r in scanner:romax-scan worker:romax-work; do sudo systemd-run --pipe --wait -p User=${r#*:} -p EnvironmentFile=/etc/romax/${r%:*}.env /usr/bin/python3 -E -s -B $base/preflight.py ${r%:*}; done
sudo systemctl start romax-scan romax-work
```
- [ ] Preflight y servicios pasan; si ClamAV aún no tiene firmas, esperar a `clamav-freshclam`.

**5. One y worker Gmail**
- [ ] En Vercel Production activar `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED=true` y `VITE_ROMAX_AUTOMATION_ENABLED=true`; desplegar manualmente el commit aprobado.
- [ ] Desplegar `romax-gmail-attachment-worker` y el cambio de `romax-gmail-connection`.
- [ ] Configurar los secretos solo en Supabase: `ROMAX_GMAIL_ATTACHMENT_AUTOMATION_ENABLED=true`, secreto nuevo `ROMAX_GMAIL_ATTACHMENT_WORKER_SECRET` (32+ caracteres), y switches de discovery/quarantine en `true`.
- [ ] Programar solo `romax-gmail-attachments` cada 5 minutos, con timeout de 150 s. Confirmar que el cron existente de sincronización Gmail conserva su configuración.
- [ ] En One, el propietario ROMAX pulsa «Encender». Desde entonces se procesan adjuntos nuevos elegibles; archivos históricos requieren aprobación individual por huella.

## Revisión del piloto
- [ ] Durante 30 días, revisar en One los estados y propuestas. Nada se acepta, cotiza, guarda ni envía automáticamente.
- [ ] Confirmar aislamiento de otra organización y que si ClamAV falla, el lector no procesa y aparece el estado/alerta.
- [ ] El vencimiento de `eligible_organizations.expires_at` cierra la compuerta en la base sin intervención: no se consultan nuevos adjuntos en Gmail, no se descargan, no se encolan ni se leen.

## Cierre al día 30
- [ ] Apagar solo el cron `romax-gmail-attachments`; no cambiar el cron de sincronización Gmail.
- [ ] En One, el propietario apaga la lectura. Detener los servicios ROMAX y parar la EC2 en AWS para cortar el costo.
- [ ] Conservar resultados y evidencia; una extensión o activación permanente requiere otra autorización.

## Reversión inmediata
`SELECT romax_extract_private.stop_reading('canario');` → desactivar el cron exacto `romax-gmail-attachments` → detener servicios → parar la EC2. Quitar variables de Vercel solo si se decide revertir la pantalla; usar la reversión de la migración únicamente tras exportar evidencia y aprobarlo.
