# ROMAX GMAIL-IA-01D — Seguridad y trazabilidad

Depende de IA-01C (PR #164). Nada se ha desplegado ni aplicado en Cloud.

## Revisión de la Edge Function existente

`romax-gmail-connection` se publica con `verify_jwt=false`. En el código, antes de cualquier acción:

1. exige el `Origin` configurado;
2. valida el token del usuario contra Supabase Auth (`auth.getUser`);
3. exige que la organización del cuerpo coincida con la configurada en el servidor;
4. exige un miembro `owner` activo de una empresa proveedora activa.

No se encontró una ruta que ejecute acciones sin esos controles. `ai-security.test.ts` lo fija como prueba para cada acción. No se modificó el handler. La revisión es sobre el código del repositorio.

## Cambios

- **Worker:** `ai-worker-auth.ts`. Apagado salvo `ROMAX_GMAIL_AI_WORKER_ENABLED=true`; secreto de 32 caracteres o más en cabecera propia; rechaza llamadas de navegador; la organización sale de la configuración. No está montado en ningún endpoint.
- **Trazabilidad:** `romax_gmail_ai_queue_events`, de solo inserción, registra cada cambio de estado.
- **Sin pérdidas:** un trabajo que llega a dead-letter (por reintentos o por caída del worker) genera la alerta `retries_exhausted`. Recuperarlo la cierra.

## Controles contra instrucciones maliciosas

- El clasificador recibe solo texto: sin herramientas, base de datos ni credenciales.
- Su salida se valida con claves exactas y la evidencia debe ser literal.
- No elige la acción; crear o vincular exige evidencia detectada por el servidor y la base vuelve a comprobar.
- Enlaces y adjuntos no se abren.

## Exposición de información

No se persisten cuerpos completos: asunto, remitente, extracto de 500 caracteres y evidencias de 300. El texto libre del modelo (`reason`) no se guarda. El motor no escribe logs.

## Riesgos pendientes

- Un remitente externo que conozca una referencia SC/RMX puede quedar vinculado como evento a esa oportunidad. No modifica datos, pero la interfaz (IA-05) debe mostrar el remitente.
- Las alertas guardan extractos de correos: falta definir plazo de retención.
- QA y producción comparten base de datos: los candidatos no deben aplicarse allí para probar.
- El secreto del worker se configura como secreto de la Edge Function cuando se autorice IA-07; nunca en el repositorio.

## Rollback

Cerrar el PR. En entornos desechables: eliminar el trigger `romax_gmail_ai_queue_trace`, su función y la tabla de eventos.

## Siguiente paso

IA-01E: migración oficial y QA integral.
