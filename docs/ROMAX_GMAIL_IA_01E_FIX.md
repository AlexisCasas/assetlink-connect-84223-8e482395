# GMAIL-IA-01E-FIX — Integración técnica

Solo datos sintéticos. Nada desplegado, sin migración en Cloud, sin cron y sin proveedor de IA.

## Recorrido
`romax-gmail-ai-worker` (POST) → autenticación del worker → token de Gmail (solo lectura) → sincronización por `historyId` → cola persistente → carga del hilo → clasificador → política → `romax_gmail_ai_apply` (efecto y cierre del trabajo en una transacción).

## Cursor durable
Tabla `romax_gmail_ai_cursors`. `romax_gmail_ai_ingest` encola una página y mueve el cursor en la misma transacción, con control de versión.

| Situación | Resultado |
|---|---|
| Primera ejecución | Empieza desde el presente; no importa histórico |
| Caída a mitad de página | La página se vuelve a leer; el encolado es idempotente |
| Dos ejecuciones simultáneas | Solo una mueve el cursor |
| `historyId` caducado | Recupera por fecha, máximo 7 días; si el hueco es mayor, queda en `gap_detected_at` |
| Token de página caducado | Reinicia el mismo rango |

## Remitentes
Citar una referencia ya no basta para vincular. Se vincula solo si el mensaje está en la misma conversación, viene del remitente original o de su dominio corporativo (no dominios públicos), o fue enviado por el buzón de ROMAX. En otro caso: alerta `unverified_sender`.

Límite: no se verifica SPF/DKIM/DMARC; una cabecera `From` falsificada que imite al cliente pasaría este control. Vincular solo registra el evento, no modifica la oportunidad.

## Configuración del worker (secretos del backend, ninguno configurado)
`ROMAX_GMAIL_AI_WORKER_ENABLED`, `ROMAX_GMAIL_AI_WORKER_SECRET` (≥32 caracteres, cabecera `x-romax-worker-secret`), más las variables Gmail ya existentes. `supabase/config.toml` no se modificó: con `verify_jwt` por defecto, quien invoque debe enviar además una clave JWT del proyecto.

## Límites por ejecución
5 páginas, 10 trabajos, 60 segundos para tomar trabajos nuevos.

## Pendiente
Medición de precisión con correos reales (requiere autorización), interfaz de alertas, programación cada 5 minutos.
