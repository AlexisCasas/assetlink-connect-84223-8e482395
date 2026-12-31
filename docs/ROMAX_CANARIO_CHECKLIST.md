# Activación permanente de lectura automática ROMAX en One

**No ejecutar sin las autorizaciones.** Ningún secreto va a GitHub, chat ni capturas. No usar `service_role`. **Nunca `supabase db push`.** Alcance: una organización ROMAX; al encenderse una vez, los adjuntos Gmail elegibles que lleguen y se vinculen a una oportunidad se procesan automáticamente; revisión humana en One. Los archivos no vinculados o anteriores a la activación quedan pendientes.

Avance real, con lo comprobado y lo pendiente: [ROMAX_PILOTO_BITACORA.md](ROMAX_PILOTO_BITACORA.md).

## Autorizaciones (propietario)
- [x] A1 Autorizar operación permanente de la EC2 (estimado ~US$77 por mes). Confirmar en Billing que el crédito disponible cubre el primer mes y revisar cargos/alertas de presupuesto.
- [x] A2 Aceptar `NoNewPrivileges=false` en `romax-box`.
- [x] A3 Fusionar el PR y aplicar solo `20261230120000_romax_attachment_automation.sql` más su SQL de operador.
- [x] A4 Activar las cuentas de servicio y los servicios de la EC2.
- [x] A5 Desplegar la función de conservación de adjuntos y activar únicamente su cron; mantener intacto el cron de sincronización Gmail existente.
- [x] A6 Identificar la organización ROMAX exacta. La habilitación no vence sola; el propietario puede apagarla en One y el operador puede retirar la elegibilidad.

## Preparación (propietario u operador autorizado)
**1. Instancia nueva** (AWS, us-east-2): Ubuntu 24.04, `m7i-flex.large`, gp3 de 40 GB con cifrado activado. No reutilizar la del ensayo: su disco no está cifrado, el cifrado no se puede activar en el volumen existente y copiarlo arrastraría restos del ensayo.
Se puede crear desde AWS CloudShell con `workers/romax-extraction/deploy/aws_launch_instance.sh`, reemplazando antes `__MY_IP__` y `__PUBLIC_KEY__`.
- [x] Security group: única entrada SSH (22) desde tu IP; ningún puerto para los workers. Salida solo a lo necesario (443, 80 para los repositorios de paquetes, DNS y NTP).
- [x] IMDSv2 obligatorio, sin rol IAM en la instancia y protección contra terminación activada.
- [x] Verificar en *Volumes*: `Encrypted = Yes`. La instancia del ensayo queda detenida; no borrarla sin decidirlo aparte.

Si el SSH directo no conecta, permitir en el security group la lista `com.amazonaws.us-east-2.ec2-instance-connect` y entrar con EC2 Instance Connect. Para configurar y arrancar están `deploy/configure_env.sh` y `deploy/start_services.sh`.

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
- [x] Copiar solo las cuatro líneas `ROMAX_READER_IMAGE_*` al `box.env`. Verificar `/var/lib/romax-box` como `romax-box:romax-link`. Ningún servicio ROMAX activo.

**3. Base de producción** (proyecto `hplchnsseylngjopgbtl`):
Como el historial de migraciones de producción no coincide con el repositorio, primero comprobar que existe todo lo que la migración usa. Pegar en el SQL Editor del proyecto `hplchnsseylngjopgbtl`; es solo lectura y debe devolver **cero filas**:
```sql
SELECT 'missing table ' || t AS problema FROM unnest(ARRAY[
 'public.organizations','public.organization_members','public.romax_opportunities','public.romax_opportunity_attachments',
 'romax_docs_private.download_attempts','romax_extract_private.jobs','romax_extract_private.reading_switch',
 'romax_extract_private.document_gate','romax_extract_private.document_authorizations',
 'romax_scan_private.receipts','romax_scan_private.signing_keys','romax_runtime_private.test_marker']) t
 WHERE to_regclass(t) IS NULL
UNION ALL SELECT 'missing function ' || f FROM unnest(ARRAY[
 'romax_docs_private.deny_event_mutation','romax_extract_private.require_authorization','romax_extract_private.stop_reading',
 'romax_extract_private.source','romax_extract_private.assert_scope','romax_extract_private.assert_source',
 'romax_extract_private.enqueue','romax_scan_private.source_for_scan','public.romax_register_gmail_attachment_metadata',
 'public.romax_claim_attachment_downloads','public.romax_finish_attachment_download']) f
 WHERE NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname||'.'||p.proname=f)
UNION ALL SELECT 'missing role ' || r FROM unnest(ARRAY['romax_scan_api','romax_work_api','romax_reader']) r
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r)
UNION ALL SELECT 'missing extension ' || e FROM unnest(ARRAY['pg_cron','pg_net','supabase_vault']) e
 WHERE NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname=e)
UNION ALL SELECT 'already applied: romax_automation_private' WHERE to_regnamespace('romax_automation_private') IS NOT NULL;
```
Si devuelve alguna fila, detenerse y revisarla antes de aplicar nada.

Después consultar solo el cron de conservación ROMAX. No pausar ni cambiar otros trabajos Gmail:
```sql
SELECT jobid,jobname,active FROM cron.job WHERE jobname='romax-gmail-attachments';
-- Si existe un job anterior, desactivar solo este:
SELECT cron.alter_job(jobid,active:=false) FROM cron.job
WHERE jobname='romax-gmail-attachments' AND active;
```
- [x] Aplicar el contenido completo de la migración nueva y ningún otro archivo de migración.
- [x] Ejecutar el SQL de operador del documento principal para la organización ROMAX elegida y una clave de firma nueva; no definir expiración.
- [x] Verificar marca permanente, una sola clave, exactamente una organización elegible, sin fecha de vencimiento, y ninguna política encendida.
- [x] Renovar y desbloquear las cuentas de servicio con sus roles correspondientes.

**4. Configurar EC2**: completar los tres `.env` con la clave anon, usuarios, contraseñas nuevas, clave de firma, UID/GID e IDs de imagen. Mantener `ROMAX_ATTACHMENTS_ENABLED=false` mientras se preparan credenciales; antes del preflight autorizado, ponerlo en `true`.
```bash
base=/opt/romax/workers/romax-extraction
sudo systemctl start romax-clamd romax-box
sudo -u romax-work python3 -E -s -B $base/deploy/host_check.py read
sudo -u romax-scan python3 -E -s -B $base/deploy/host_check.py scan
for r in scanner:romax-scan worker:romax-work; do sudo systemd-run --pipe --wait -p User=${r#*:} -p EnvironmentFile=/etc/romax/${r%:*}.env /usr/bin/python3 -E -s -B $base/preflight.py ${r%:*}; done
sudo systemctl enable --now romax-clamd romax-box romax-scan romax-work
systemctl is-enabled romax-clamd romax-box romax-scan romax-work
```
- [x] Las cuatro líneas de `is-enabled` dicen `enabled` (sin eso los workers no vuelven tras un reinicio). Reiniciar una vez la instancia y comprobar que los cuatro quedan `active`.
- [x] Preflight y servicios pasan; si ClamAV aún no tiene firmas, esperar a `clamav-freshclam`.

**5. One y worker Gmail** (el secreto se guarda antes en Vault como `romax_attachment_worker_secret`; el mismo valor va en el secreto de función `ROMAX_GMAIL_ATTACHMENT_WORKER_SECRET` y en ningún otro lugar)
- [x] En Vercel Production activar `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED=true` y `VITE_ROMAX_AUTOMATION_ENABLED=true`; desplegar manualmente el commit aprobado.
- [x] Desplegar solo `romax-gmail-attachment-worker`; no redesplegar `romax-gmail-connection`.
- [x] Configurar los secretos solo en Supabase: `ROMAX_GMAIL_ATTACHMENT_AUTOMATION_ENABLED=true`, secreto nuevo `ROMAX_GMAIL_ATTACHMENT_WORKER_SECRET` (32+ caracteres), y switches de discovery/quarantine en `true`.
- [x] Programar solo `romax-gmail-attachments` cada 5 minutos, con timeout de 150 s. Confirmar que el cron existente de sincronización Gmail conserva su configuración.
- [x] En One, el propietario ROMAX pulsa «Encender». Desde entonces se procesan adjuntos nuevos elegibles; archivos históricos requieren aprobación individual por huella.

**6. Alarmas** (hechas con `deploy/aws_alarms.sh`; falta confirmar el correo): crear el presupuesto de AWS y la alarma de estado de la instancia descritos en «Salud y costo» del documento principal.

**Para actualizar o revertir el código en la EC2:** `git checkout <commit>` en el clon, detener los cuatro servicios, repetir `host_setup_podman.sh` (conserva los `.env`), reconstruir los lectores si cambiaron (copiando los IDs nuevos a `box.env`) y volver a arrancar.

## Primeros 30 días de observación
- [ ] Revisar en One estados y propuestas. Nada se acepta, cotiza, guarda ni envía automáticamente.
- [ ] Confirmar aislamiento de otra organización y que, si ClamAV falla, el lector no procesa y One muestra estado/alerta.
- [ ] Verificar que los adjuntos sin oportunidad vinculada quedan pendientes y que no se incorpora el histórico automáticamente.
- [ ] Revisar disponibilidad de EC2, memoria, disco, firmas de ClamAV y heartbeats de los workers.
- [ ] Al día 30, continuar la operación si las métricas y resultados son correctos. La automatización permanece habilitada; no hay apagado programado.

## Pausa o cierre
- [ ] Para detener lectura, el propietario apaga la automatización en One; para parar Gmail attachment polling, el operador desactiva solo `romax-gmail-attachments`. No cambiar el cron normal de sincronización Gmail.
- [ ] Para cortar el costo de cómputo, `sudo systemctl disable --now romax-work romax-scan romax-box romax-clamd` (solo detener no alcanza: vuelven al reiniciar) y parar la EC2 en AWS. Para reanudar: `sudo systemctl enable --now romax-clamd romax-box romax-scan romax-work`.
- [ ] Conservar resultados y evidencia antes de retirar configuración o migración.

## Reversión inmediata
`SELECT romax_extract_private.stop_reading('canario');` → desactivar el cron exacto `romax-gmail-attachments` → `sudo systemctl disable --now romax-work romax-scan romax-box romax-clamd` → parar la EC2. Quitar variables de Vercel solo si se decide revertir la pantalla; usar la reversión de la migración únicamente tras exportar evidencia y aprobarlo.
