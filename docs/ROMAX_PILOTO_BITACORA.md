# Bitácora de activación: lectura automática de adjuntos ROMAX

Estado al **2026-12-30**. Este repositorio es público: aquí no se anotan secretos, direcciones IP, identificadores de instancia ni identificadores de la organización.

Procedimiento completo: [ROMAX_CANARIO_CHECKLIST.md](ROMAX_CANARIO_CHECKLIST.md). Funcionamiento, costos y salud: [ROMAX_LECTURA_AUTOMATICA.md](ROMAX_LECTURA_AUTOMATICA.md).

> **El recorrido completo se comprobó en producción el 2026-12-30 con un correo de prueba y un PDF inventado.** No se ha probado en producción un archivo infectado, uno no admitido ni la caída de un servicio.

## Hecho

| Qué | Cómo se comprobó |
|---|---|
| PR [#249](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/pull/249) fusionado en `productization/mvp` (commit `3604bb5`) | CI en verde antes de fusionar (39 de 39) |
| Migración `20261230120000_romax_attachment_automation.sql` aplicada desde el SQL Editor, sin `supabase db push` | 6 tablas nuevas, todas con RLS; ninguna organización elegible ni encendida al terminar |
| SQL de operador: marca permanente, clave de firma nueva y una organización ROMAX elegible, sin vencimiento | Sin marca de prueba, una sola clave, una organización elegible, cero encendidas |
| Vercel Production: `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED` y `VITE_ROMAX_AUTOMATION_ENABLED` en `true`, despliegue manual de `3604bb5` | Despliegue en `READY` |
| Función `romax-gmail-attachment-worker` publicada (solo esa) | Aparece activa en el proyecto de producción |
| Secretos de la función y secreto de Vault `romax_attachment_worker_secret` | Cargados por el propietario; la función acepta la llamada del cron |
| Cron `romax-gmail-attachments` cada 5 minutos | Responde `200` con `{"skipped":"disabled"}`; el cron `romax-gmail-ai-sync` quedó sin cambios |
| Instancia EC2 nueva en `us-east-2` (`m7i-flex.large`, 40 GB cifrados) | Creada con `aws_launch_instance.sh` |
| ClamAV, Podman sin root y los cuatro lectores instalados en el commit `3604bb5` | El instalador y la construcción terminaron sin errores |
| Configuración de los tres `.env` y contraseñas nuevas para las tres cuentas de servicio | `configure_env.sh`; las tres cuentas desbloqueadas y la clave de firma coincide con la de la base |
| Cuatro servicios habilitados | `start_services.sh`: 11 controles en `PASS`, incluidos los cuatro lectores y la detección del virus de prueba EICAR |
| Vuelven solos tras reiniciar | Los cuatro `active` y el worker volvió a reportar a producción |
| Presupuesto de US$90 al mes (antes de créditos) y alarma de estado de la instancia | `aws_alarms.sh` |
| El propietario pulsó «Encender» en One | El cron responde `200` revisando 10 solicitudes por vuelta y aparece la señal de vida `mail` |
| No se procesa el histórico | Los adjuntos anteriores figuran como «Anterior a la activación» y no se creó ningún trabajo |
| Prueba real controlada: correo desde una cuenta externa con un PDF inventado | La IA lo dejó como alerta, una persona pulsó «Crear oportunidad», el adjunto se conservó, ClamAV lo dio por limpio y el lector generó 9 propuestas |
| Propuestas visibles en One | El propietario las vio en la solicitud; no se incorporó ninguna a una cotización |
| Solicitud de la prueba controlada marcada como descartada, con autorización del propietario | No se borró nada: el archivo y la lectura quedan como evidencia |
| Dos solicitudes de prueba sin correo real marcadas como descartadas, con autorización del propietario | Daban fallos en cada vuelta; la siguiente salió con `failed: 0`. No se borró nada |

Los scripts están en [`workers/romax-extraction/deploy/`](../workers/romax-extraction/deploy/). Ninguno guarda secretos: `configure_env.sh` los pide al ejecutarse, genera las contraseñas dentro del servidor y solo muestra sus hashes.

## Falta

1. Confirmar la suscripción por correo de las alarmas (llega de *AWS Notifications*).
2. Revisión a los 30 días, incluidos los casos de error (antivirus caído, formato no admitido, aislamiento entre organizaciones).

## Decisiones

- **AWS para el piloto**, pagado con los créditos de la cuenta. El costo estimado es de unos US$77 al mes. Se revisa a los 30 días: en reposo la máquina reporta unos 6 GB libres de 8. Los workers no dependen de AWS y pueden moverse a un VPS.
- **`romax-box` usa `NoNewPrivileges=false`**, aceptado por el propietario para que Podman sin root pueda aislar los lectores.
- **La máquina del ensayo no se reutiliza:** su disco no está cifrado. Está detenida y sigue sin eliminar.

## Para tener presente

- Si el mensaje depende de un adjunto («adjunto los términos de referencia»), la solicitud no se crea sola: queda en **Por evaluar** hasta que una persona pulsa «Crear oportunidad». Es un clic por solicitud, no por archivo.
- Una línea fuera de las secciones conocidas (por ejemplo un título) marca la lectura como «en parte».
- El detalle de la solicitud no se actualiza solo: hay que recargar la página.
- «La solicitud de lectura no está activada» se refiere al pedido manual de lectura, apagado a propósito. La lectura automática no lo necesita.
- **SSH:** el grupo de seguridad admite la IP del propietario y el servicio EC2 Instance Connect de AWS. El SSH directo desde la PC del propietario no conectó (tiempo agotado, causa sin identificar); se administra con EC2 Instance Connect desde la consola.
- En esa terminal del navegador el pegado puede duplicarse. Los scripts lo toleran.
- La cuenta de AWS solo permite EC2 en `us-east-2`.
- El plan gratuito termina cuando se agotan los créditos o vence su plazo. Para operar de forma permanente hay que pasar antes a un plan de pago.
- La instancia no tiene IP fija: cambia al detenerla y arrancarla (no al reiniciar).
- Las alarmas avisan de la instancia y del gasto. **Ninguna alerta de los workers llega por correo**; se ven en One o en la base.
- La Supabase CLI usa una sola sesión por equipo. Antes de publicar funciones hay que entrar con la cuenta dueña del proyecto (`supabase login`).

## Cómo revertir

| Parte | Cómo |
|---|---|
| Lectura | Apagar en One, o `SELECT romax_extract_private.stop_reading('canario');` |
| Cron de adjuntos | `SELECT cron.unschedule('romax-gmail-attachments');` |
| One | Quitar las dos variables de Vercel y volver al despliegue del commit `814d8dd` |
| Base de datos | Script en `supabase/rollback/`, solo después de exportar la evidencia |
| EC2 | `sudo systemctl disable --now romax-work romax-scan romax-box romax-clamd` y detener la instancia. Eliminarla es definitivo y requiere quitar antes la protección |
