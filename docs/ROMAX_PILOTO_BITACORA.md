# Bitácora de activación: lectura automática de adjuntos ROMAX

Estado al **2026-12-30**. Este repositorio es público: aquí no se anotan secretos, direcciones IP, identificadores de instancia ni identificadores de la organización.

Procedimiento completo: [ROMAX_CANARIO_CHECKLIST.md](ROMAX_CANARIO_CHECKLIST.md). Funcionamiento, costos y salud: [ROMAX_LECTURA_AUTOMATICA.md](ROMAX_LECTURA_AUTOMATICA.md).

> **Todavía no está comprobado que la lectura funcione en producción.** No se ha procesado ningún archivo real y el interruptor de One sigue apagado.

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
| Instancia EC2 nueva en `us-east-2` (`m7i-flex.large`, 40 GB) | Creada con [aws_launch_instance.sh](../workers/romax-extraction/deploy/aws_launch_instance.sh), que informa el disco cifrado |

La instancia se creó con una sola entrada (SSH desde la IP del propietario), IMDSv2 obligatorio, sin rol IAM y con protección contra terminación. El script lo pide así a AWS; de esos puntos solo el cifrado y el origen de SSH aparecen en su salida.

## Falta

1. Entrar por SSH, instalar con `host_setup_podman.sh` y construir los lectores.
2. Renovar y desbloquear las tres cuentas de servicio.
3. Completar `scanner.env`, `worker.env` y `box.env` en la instancia.
4. Preflight, habilitar los cuatro servicios y comprobar que vuelven tras un reinicio.
5. Crear el presupuesto de AWS y la alarma de estado de la instancia.
6. El propietario pulsa «Encender» en One.
7. Prueba real controlada de punta a punta. Recién después puede afirmarse que funciona.

No pulsar «Encender» antes de terminar los pasos 1 a 5.

## Decisiones

- **AWS para el piloto**, pagado con los créditos de la cuenta. El costo estimado es de unos US$77 al mes. Se revisa a los 30 días con datos de memoria; los workers no dependen de AWS y pueden moverse a un VPS.
- **`romax-box` usa `NoNewPrivileges=false`**, aceptado por el propietario para que Podman sin root pueda aislar los lectores.
- **La máquina del ensayo no se reutiliza:** su disco no está cifrado. Se ordenó detenerla y sigue sin eliminar.

## Para tener presente

- La cuenta de AWS solo permite EC2 en `us-east-2`.
- El plan gratuito termina cuando se agotan los créditos o vence su plazo. Para operar de forma permanente hay que pasar antes a un plan de pago.
- La instancia no tiene IP fija: cambia al detenerla y arrancarla. Si cambia la IP del propietario, hay que actualizar la regla SSH del security group.
- La Supabase CLI usa una sola sesión por equipo. Antes de publicar funciones hay que entrar con la cuenta dueña del proyecto (`supabase login`).

## Cómo revertir

| Parte | Cómo |
|---|---|
| Lectura | `SELECT romax_extract_private.stop_reading('canario');` |
| Cron de adjuntos | `SELECT cron.unschedule('romax-gmail-attachments');` |
| One | Quitar las dos variables de Vercel y volver al despliegue del commit `814d8dd` |
| Base de datos | Script en `supabase/rollback/`, solo después de exportar la evidencia |
| EC2 | Deshabilitar los servicios y detener la instancia. Eliminarla es definitivo y requiere quitar antes la protección |
