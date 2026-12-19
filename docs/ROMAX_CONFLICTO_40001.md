# Conflictos sin reintentos (error 40001)

Candidato de repositorio. Nada aplicado en Cloud.

## Problema

PostgREST 14 repite sin fin una llamada que falla con SQLSTATE `40001` ([nota de Supabase](https://supabase.com/kb/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b)). Nuestras funciones usan ese código para decir «otra persona cambió esto antes», que no deja de ser cierto al repetir.

## Cambio

Cuatro funciones que llaman personas con sesión rechazan el conflicto con un error propio de PostgREST (`PGRST`), que no se repite. La API responde **HTTP 409** con el mismo `code` `40001` y el mismo mensaje. La comparación de versiones, los bloqueos, las firmas, los permisos y el dueño no cambian.

| Función que llama la aplicación | Pantalla | Qué ve la persona |
|---|---|---|
| `romax_save_quote_draft` | Cotización | **Nuevo:** aviso de cambio y se carga la versión actual |
| `romax_save_request_review` | Vinculación y revisión de la solicitud | aviso que ya existía |
| `romax_extract_review_human` | Revisión de propuestas | aviso que ya existía |
| `update_facility_management_internal_work_order_schedule` | Planificación de la orden | aviso que ya existía |

`romax_save_request_review_verified` (servidor) comparte el núcleo con la segunda y queda corregida; su código `40001` se conserva. La usa el guardado con propuestas de «Releer hilo Gmail»: la función `romax-gmail-connection` responde 409 y la pantalla comprueba si hay una revisión más nueva. Si la hay, dice que la solicitud cambió y debe revisarse, conserva lo escrito y no deja guardar encima; si no, dice que la propuesta venció o la conexión no está disponible. No requiere volver a desplegar esa función.

Quien llame por SQL ve el SQLSTATE `PGRST` en vez de `40001`. Las pruebas que lo esperaban están actualizadas.

## Pruebas

`ROMAX conflict without retries` usa PostgREST 14.5 en una base desechable con datos sintéticos: reproduce las repeticiones, actualiza con datos presentes, comprueba conflicto, guardado normal, dos personas a la vez, otra organización, visitante anónimo, permisos, reversión, instalación desde cero y las pruebas existentes de estas funciones.

## Ensayo de respaldo y restauración

`scripts/qa/romax_backup_restore_drill.sh` (trabajo `backup-restore` del CI) vuelca una base desechable con datos sintéticos, la restaura en una vacía y compara nombres, cantidades y huellas, sin imprimir filas. Prueba el procedimiento, **no** es un respaldo de Cloud.

La exportación estándar (`supabase db dump`) no basta por sí sola. El ensayo mostró y el script corrige:

| Hueco | Efecto al restaurar sin corregir | Corrección |
|---|---|---|
| Permisos por defecto de un proyecto nuevo | casi todas las funciones quedan con permisos de más | retirarlos antes de cargar el esquema |
| Políticas de `storage` y disparadores de `auth` | se pierden las reglas de acceso a archivos y el alta de usuarios | archivo adicional generado desde el origen |
| Tareas programadas | no se restauran | se recrean **desactivadas** |
| Comentarios dentro de funciones | la CLI borra algunas líneas | sin efecto en la ejecución |
| Tablas internas de Storage (`buckets_vectors`, `vector_indexes`) | la carga se detiene | excluidas; este proyecto no las usa |

Para respaldar Cloud hace falta la cadena de conexión con la contraseña de la base (solo en el equipo de quien lo ejecute, nunca en el repositorio ni en un informe), Supabase CLI con Docker, y un lugar cifrado fuera del repositorio. Los archivos de Storage, los secretos y las tareas programadas van aparte.

## Funciones de servidor pendientes (otro incremento)

| Prioridad | Función (quién la llama) | Cuándo falla | Riesgo al repetir |
|---|---|---|---|
| 1 | `romax_claim_attachment_downloads` (`romax-gmail-connection`) | la descarga ya está reservada | repite mientras dure la otra reserva y puede ejecutar la reserva más tarde |
| 1 | `romax_gmail_ai_apply` / `_core` (`ai-worker`) | se perdió la concesión | no deja de fallar |
| 2 | `romax_finish_attachment_download` | la reserva venció o fue reemplazada | no deja de fallar |
| 2 | `romax_unscanned_document_access` | el documento cambió | no deja de fallar |
| 3 | `romax_ai_shadow_add_items` | el muestreo avanzó | depende de los argumentos |
| 3 | `romax_extract_*` (`enqueue`, `claim`, `finish`, `cancel`) | trabajo ocupado, concesión vencida | no se encontró quién las llame en la aplicación; los servicios candidatos usan envolturas propias |

Además, las migraciones `20261216170000` y `20261216180000` (prioridad, envío, reajuste, responsable, no cotizada) usan `40001`. Hay que corregirlas **antes** de aplicarlas en cualquier entorno con la API.

## Publicación (requiere autorización aparte)

1. Confirmar PostgREST y que las cuatro funciones siguen siendo las revisadas. La migración compara su huella y, si alguna cambió, se detiene sin modificar nada.
2. Aplicar solo `20261218235900_romax_conflict_without_retry.sql` como una transacción, en horario de poco uso. No usar `supabase db push`, que arrastraría otras migraciones pendientes. Como su fecha es posterior a las de esas pendientes, aplicarlas después exigirá revisar el orden del historial (la CLI pide `--include-all`).
3. Publicar la pantalla. El orden entre 2 y 3 no importa: el código de error no cambia.
4. Comprobar sin crear conflictos: definiciones, permisos y que guardar sigue funcionando. Provocar un conflicto real solo con datos de prueba autorizados.
5. Vigilar respuestas 409 y errores 500 de esas cuatro rutas.

Si había llamadas repitiéndose antes de aplicar, pueden terminar al cambiar la función o requerir reiniciar la API. Revisar la actividad de la base.

## Reversión

Ejecutar `supabase/rollback/20261218235900_romax_conflict_without_retry.sql` como propietario. Restaura exactamente las definiciones anteriores (lo verifica por huella), **y con ellas vuelven las repeticiones**. La pantalla puede quedarse: funciona con ambas versiones.
