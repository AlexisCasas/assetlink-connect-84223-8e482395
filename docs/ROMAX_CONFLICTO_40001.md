# Conflictos sin reintentos (error 40001)

## Estado

| Incremento | Estado |
|---|---|
| Cuatro funciones que llaman personas con sesión (PR #226) | **Publicado** el 2026-12-18: fusión `4d0f6d0f633157affd2fb3e4ba0fca086992a574`, migración `romax_conflict_without_retry` aplicada sola (historial de 140 a 141) y pantalla desplegada |
| Diez funciones de servidor (PR #227) | **Publicado** el 2026-12-21: fusión `b5706b4ee0b4b953cd96a11b5b6bed1904c87725`, migración `romax_server_conflict_without_retry` aplicada sola (historial 141 → 142), sin despliegue. Verificado en solo lectura; las pruebas funcionales con actividad real siguen pendientes (ver más abajo) |
| Funciones de prioridad y responsables | No instaladas; corrección propuesta abajo |

En la publicación del PR #226 se verificaron definiciones, dueño, permisos y configuración; no se guardó nada en producción, así que las pruebas funcionales con sesión siguen pendientes.

## Problema

PostgREST 14 repite sin fin una llamada que falla con SQLSTATE `40001` ([nota de Supabase](https://supabase.com/kb/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b)). Nuestras funciones usan ese código para decir «otra persona cambió esto antes», que no deja de ser cierto al repetir.

## Cambio publicado (PR #226)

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

## Publicación del PR #226 (hecha)

Se aplicó únicamente `romax_conflict_without_retry` (sin `supabase db push`) y luego se desplegó la pantalla. Cloud registra cada migración con la hora en que se aplicó, por lo que su historial no coincide con los nombres de archivo del repositorio.

## Reversión del PR #226

Ejecutar `supabase/rollback/20261218235900_romax_conflict_without_retry.sql` como propietario. Restaura exactamente las definiciones anteriores (lo verifica por huella), **y con ellas vuelven las repeticiones**. La pantalla puede quedarse: funciona con ambas versiones.

# Incremento 2: funciones de servidor

## Qué pasa hoy

Las llama el servidor con la clave de servicio. El mismo `40001` produce tres efectos distintos:

| Efecto | Función | Mensaje | Quién la llama |
|---|---|---|---|
| **Actúa tarde**: repite hasta que la condición desaparece y entonces ejecuta | `romax_claim_attachment_downloads` | `Download already reserved` | `romax-gmail-connection` |
| **Actúa tarde** | `romax_extract_claim` | `Job not claimable`, `Worker concurrency limit` | nadie desplegado |
| **Actúa tarde** | `romax_extract_enqueue` | `Extraction already active`, `Extraction queue limit` | nadie desplegado |
| Repite sin fin | `romax_finish_attachment_download` | `Download reservation expired or superseded` | `romax-gmail-connection` |
| Repite sin fin | `romax_unscanned_document_access` | `Document changed` | `romax-gmail-connection` |
| Repite sin fin | `romax_ai_shadow_add_items` | `sampling moved meanwhile` | `romax-gmail-ai-shadow` |
| Repite sin fin | `romax_extract_finish`, `romax_extract_cancel` | hash o concesión vencidos, trabajo terminado, documento cambiado | nadie desplegado |
| Termina sola (una repetición) | `romax_gmail_ai_apply` | `lease lost` | `romax-gmail-ai-worker` |

«Actúa tarde» es lo más serio: quien llamó ya se rindió y la reserva ocurre minutos después, sin que nadie la espere.

`romax_gmail_ai_apply` solo rechaza así cuando la concesión vence a mitad de la operación; al repetir, la primera comprobación responde `lease_lost` y termina. Se cambia por coherencia.

`romax_extract_private.review` también usa `40001`, pero su envoltura `romax_extract_review` no tiene permiso de ejecución para ningún rol de la API: no se modifica.

## Cambio

Migración `20261219000000_romax_server_conflict_without_retry.sql`: diez funciones, trece mensajes. Igual que antes, solo cambia la instrucción que rechaza; la respuesta es HTTP 409 con `code` `40001` y el mismo mensaje. Los bloqueos, las comparaciones, las concesiones, las firmas y los permisos no cambian. Si alguna función no es la revisada, se detiene sin modificar nada.

## Quién recibe la respuesta

| Llamador | Qué hace con el 409 |
|---|---|
| `romax-gmail-connection` al reservar | responde 409 «No se pudo reservar la selección»; no descarga nada |
| al terminar una descarga | marca el resultado como incierto; no vuelve a subir ni a llamar |
| al liberar un documento | responde 409 y no entrega el archivo |
| `romax-gmail-ai-worker` | trata el error como escritura fallida y registra un reintento, que responde `lease_lost` |
| `romax-gmail-ai-shadow` | traduce `40001` a 409 `try_again` |

No hay que volver a desplegar ninguna función ni la pantalla. Quien llame por SQL ve `PGRST` en vez de `40001`; las pruebas están actualizadas.

## Pruebas

El trabajo `server-api` de `ROMAX conflict without retries` usa PostgREST 14.5 con datos sintéticos: reproduce las repeticiones y la ejecución tardía, actualiza con datos presentes y comprueba recorrido normal, cada conflicto, que repetir la llamada no produce efectos, permisos y reversión. `handler.test.ts` cubre las tres respuestas de la función de adjuntos.

## Publicación del PR #227 (hecha)

Con autorización expresa, sobre el commit revisado `20f9f52a944c85fcf61add7643b80a5b169271af` y sin copia completa previa de la base:

1. Antes de actuar coincidían el commit y la base (`4d0f6d0`), las 19 comprobaciones del CI, las huellas de las diez funciones en Cloud y el archivo de reversión; no había llamadas repitiéndose.
2. Se fusionó el PR en `productization/mvp`. El contenido fusionado es idéntico al revisado. No se generó ningún despliegue: Vercel sigue en `4d0f6d0`.
3. Se aplicó únicamente la migración, con su texto del repositorio, sin `supabase db push`.

**Verificado después (solo lectura):** historial en 142 migraciones, la última es la nueva; las diez funciones cambiaron y ninguna conserva un rechazo `40001` activo (el original queda en un comentario `/*was …*/`); cada una responde con `PGRST`, estado 409, mismo código y mensaje; dueño, `security definer`, permisos y configuración iguales a los de antes (solo el rol de servidor las llama; `assert_source` no es ejecutable por ningún rol de la API); sin errores en los registros de Postgres desde la aplicación; ninguna llamada en curso.

**Pruebas funcionales pendientes** (necesitan actividad real y autorización; no se provocan conflictos en producción):

- Una descarga y una lectura de adjunto reales de Gmail recorren las funciones modificadas sin error.
- Cuando ocurra un conflicto real, el registro del servidor muestra una sola respuesta 409, no miles de ejecuciones.
- Las funciones de cola de extracción no tienen aún quien las llame en producción: se probarán cuando se publique la cadena de adjuntos.
- Los efectos del PR #226 con una sesión real (guardar una cotización con una versión desactualizada).

El archivo de reversión sigue siendo el de la sección siguiente; con él vuelven también las repeticiones.

## Publicación del PR #227: plan original

(Conservado como referencia; ya se ejecutó como se indica arriba.)

1. Comprobar que las diez funciones siguen siendo las revisadas (la migración lo exige) y que no hay llamadas repitiéndose.
2. Aplicar solo `20261219000000_romax_server_conflict_without_retry.sql` como una transacción, en horario de poco uso. Sin `supabase db push`.
3. Comprobar en solo lectura definiciones, dueño, permisos e historial; vigilar errores de base y respuestas 409 y 500.
4. No provocar conflictos en producción.

No requiere despliegue. Fusionar el PR no aplica nada por sí solo.

## Reversión

Ejecutar `supabase/rollback/20261219000000_romax_server_conflict_without_retry.sql` como propietario. Restaura las diez definiciones exactas, **y con ellas vuelven las repeticiones**.

# Funciones aún no instaladas: prioridad y responsables

`20261216170000` y `20261216180000` no están aplicadas en Cloud y contienen cinco rechazos con `40001`:

| Migración | Mensaje |
|---|---|
| `20261216170000` | `Priority revision conflict`, `Send record conflict`, `Readjustment revision conflict` |
| `20261216180000` | `Responsible revision conflict`, `Not quoted revision conflict` |

**Propuesta:** corregir esos dos archivos directamente, en un PR propio, antes de aplicarlos. Como no se aplicaron en ningún entorno con datos, así nunca existe la versión que repite; una migración posterior de corrección dejaría una ventana entre ambas. El cambio es el mismo en cada línea:

```sql
if <condición> then raise sqlstate 'PGRST' using
  message = '{"code":"40001","message":"Priority revision conflict","details":null,"hint":null}',
  detail = '{"status":409,"headers":{}}';
end if;
```

En ese PR: actualizar `romax_priority_quote_sent.test.sql` y `romax_responsible.test.sql` para esperar `PGRST`, y probar con PostgREST 14.5 que cada conflicto responde una sola vez. La pantalla ya reconoce el código `40001`, así que no cambia.
