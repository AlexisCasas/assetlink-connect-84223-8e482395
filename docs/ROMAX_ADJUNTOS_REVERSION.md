# Adjuntos ROMAX — reversión de las seis migraciones

Fecha: 2026-12-21. Candidato solo en repositorio: **nada se aplicó en Cloud**. Probado en una base local desechable (`.github/workflows/romax-attachment-rollback.yml`, `scripts/qa/romax_attachment_rollback.sh`).

## Scripts

La séptima migración (`20261221170000_romax_document_authorization`, la compuerta de un solo documento) se revierte **antes** que las seis: su script se niega a borrar el historial de autorizaciones salvo `SET romax.allow_authorization_loss='yes'`. Quitarla elimina el límite de «un documento»: hacerlo solo con la lectura apagada.

Se ejecutan como propietario del proyecto, **en este orden** (inverso al de aplicación), cada uno en una transacción:

| Orden | Script | Quita |
|---|---|---|
| 1 | `20261218230000_romax_api_identities` | funciones `romax_svc_*`, tabla de claves de firma, roles `romax_scan_api` y `romax_work_api` |
| 2 | `20261218220000_romax_reader_access` | políticas de Storage de un solo archivo, permisos de lectura temporales, rol `romax_reader` |
| 3 | `20261218210000_romax_worker_identity` | rol `romax_worker`, lista de trabajos en espera, marca del proyecto de pruebas, esquema `romax_runtime_private` |
| 4 | `20261218200000_romax_read_requests` | función para pedir una lectura e interruptor por organización (equivale a apagar la lectura en todas) |
| 5 | `20261218190000_romax_scan_route` | revocaciones y funciones de ruta; restaura `record()` y `require_clean()` a su primera versión |
| 6 | `20261218180000_romax_scan_receipts` | constancias de escaneo, las dos reglas que exigen constancia al tomar y al guardar, rol `romax_scanner`, esquema `romax_scan_private` |

## Hallazgos de la prueba (importan también en Cloud)

- `DROP OWNED BY <rol>` cerró la conexión del servidor en la base desechable; por eso los scripts retiran los privilegios explícitamente y luego eliminan el rol.
- Quien crea un rol puede administrarlo pero no hereda sus privilegios.
- **La reversión solo se probó en la base local desechable.** El rol `postgres` de Cloud no es idéntico: no ejecutarla allí sin ensayarla antes en un proyecto de pruebas.

## Qué prueba el CI

El job `rollback` pasó en el commit `3b0bfa4`. Con las seis aplicadas: revierte 1–4; comprueba que las reglas de escaneo siguen vigentes y que la cola de extracción anterior queda intacta; revierte 5 y 6 comprobando que **se niegan** si existe una revocación o una constancia, y que con la aceptación explícita proceden; comprueba que no queda ningún objeto, rol ni política; vuelve a aplicar las seis migraciones y comprueba que quedan todas, con la lectura apagada.

## Qué no se puede revertir de forma segura

- **Constancias y detecciones:** son un registro de solo anexar. Borrarlas elimina el bloqueo permanente de un archivo infectado. Por eso los scripts 5 y 6 **se niegan** mientras existan filas, salvo `SET romax.allow_receipt_loss='yes'` en la misma sesión, y solo deben usarse con la lectura apagada y los servicios detenidos.
- **Revocaciones:** borrarlas haría válidas otra vez constancias retiradas.
- **Quitar el script 6** elimina la exigencia de constancia: la cola anterior (4E) acepta trabajos sin escaneo. Hacerlo solo con la lectura apagada.
- **Propuestas ya publicadas, trabajos y ejecuciones** pertenecen a la migración de extracción anterior: no se tocan, y por eso tampoco se deshacen.
- **Copias del documento en Storage:** los scripts no las borran; dependen del plazo de retención, aún sin definir.
- **Claves de firma** guardadas en la tabla se pierden (hay que volver a cargarlas a mano).
- **Usuarios de Auth** creados para los roles de API quedan, pero sin acceso a nada.
- **Extensión `pgcrypto`:** no se elimina (puede ser anterior).
- **Roles:** son del clúster; si algún otro proyecto los usara, la eliminación del rol fallaría.
