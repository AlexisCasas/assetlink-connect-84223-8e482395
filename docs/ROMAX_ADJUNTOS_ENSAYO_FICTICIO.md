# ROMAX · Adjuntos: ensayo controlado con archivos ficticios

Actualizado el 2026-12-22. Sustituye la nota de preparación anterior. **Este documento no autoriza nada**: cada paso que cambie Cloud, variables o servidores necesita la orden de la persona responsable. Solo archivos ficticios; ningún adjunto real ni dato de clientes.

## 1. Qué hay en Cloud (comprobado en solo lectura el 2026-12-22)

| Pieza | Estado |
|---|---|
| Migraciones de constancias, ruta de escaneo, solicitud de lectura, identidades, acceso del lector, compuerta de un documento y origen de partidas (`…romax_scan_receipts` a `…romax_document_origin`) | **Aplicadas**. Cloud les dio otro número de versión que el nombre del archivo: **no usar `supabase db push`** |
| `20261225120000_romax_document_line_origin` (origen del texto) | **Aplicada** el 2026-12-22 (versión `20261222225420` en Cloud), sin respaldo previo por decisión del responsable. Verificados columna, función `v4`, permisos y datos intactos. `v4` todavía no se ejecutó en Cloud |
| Interruptores de lectura encendidos | 0 |
| Autorizaciones abiertas | 0 (hay 1 en el historial) |
| Trabajos, ejecuciones y constancias previas | 3 trabajos terminados, 3 ejecuciones, 1 constancia; 4 partidas guardadas con origen documental; ningún texto con origen todavía |
| Variables de producción del sitio `…EXTRACTION_REQUEST`, `…EXTRACTION_REVIEW`, `…DOCUMENT_ORIGIN`, `…DOCUMENT_LINE_ORIGIN` | **No definidas** (apagadas) |
| Servidor de escaneo y lectura | No verificado desde el repositorio: confirmar dónde correrá antes de empezar |

Volver a comprobarlo antes de ensayar: puede haber cambiado.

## 2. Requisitos previos

1. Orden escrita para este ensayo, quién lo opera y la ventana (máximo 72 h).
2. Respaldo verificado (`ROMAX_PRUEBA_PRODUCCION_CONTROLADA.md`, etapa 0).
3. Confirmar que sigue presente la migración `20261225120000` (función `romax_save_opportunity_analysis_v4` y columna `document_sources`). No volver a aplicarla.
4. Un despliegue con estas variables en `true` (se leen al compilar): `VITE_ROMAX_EXTRACTION_REQUEST_ENABLED`, `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED`, `VITE_ROMAX_DOCUMENT_ORIGIN_ENABLED`, `VITE_ROMAX_DOCUMENT_LINE_ORIGIN_ENABLED`.
5. La pantalla de revisión solo aparece en la organización ROMAX, y pedir una lectura solo lo puede hacer su propietario. El ensayo se hace en esa organización, en una solicitud cuyo asunto diga **ENSAYO FICTICIO**.
6. Servidor con los tres servicios (`workers/romax-extraction/deploy/`) en modo `controlled`: `ROMAX_ENVIRONMENT=controlled`, `ROMAX_CONTROLLED_PROJECT_REF`, `…_ORGANIZATION`, `…_ATTACHMENT`, `…_UNTIL_EPOCH` y un archivo de huellas con **una sola** huella. La marca del proyecto y las credenciales, según `ROMAX_ADJUNTOS_PROCESOS.md` y el documento de producción controlada. Nada de esto se escribe en el repositorio ni en el chat.

## 3. Archivos ficticios

```bash
python3 scripts/qa/romax_rehearsal_files.py /tmp/romax-ensayo
```

Crea los dos archivos e imprime su huella SHA-256 (siempre la misma, porque los bytes no cambian). Envíe el archivo desde una cuenta propia de pruebas al buzón conectado; en la solicitud importada: **Detectar adjuntos → seleccionar → Guardar seleccionados**. Comprobar que la huella registrada del adjunto es la impresa.

Cada archivo necesita **su propia autorización y configuración**. Empezar por el `.xlsx`; repetir con el `.txt` después de cerrar el primero.

## 4. Abrir la ventana (propietario del proyecto, editor SQL)

Antes: **Solicitar lectura** debe responder que no está permitido (interruptor apagado o documento no autorizado). Después:

```sql
INSERT INTO romax_extract_private.document_authorizations
  (organization_id, attachment_id, source_hash, expires_at, reference, max_reads)
VALUES ('<organización>', '<adjunto>', '<huella>', now() + interval '4 hours', 'ensayo ficticio', 1);
INSERT INTO romax_extract_private.reading_switch VALUES ('<organización>', true)
  ON CONFLICT (organization_id) DO UPDATE SET enabled = true;
```

## 5. Recorrido del `.xlsx`

En la solicitud: **Solicitar lectura → Confirmar solicitud → Actualizar estados → Revisar**.

| # | Acción | Resultado esperado (PASS) | FAIL si |
|---|---|---|---|
| 1 | Pedir la lectura con los servicios arriba | Constancia de escaneo limpia; estado **parcial** (hay una hoja oculta) | se lee sin constancia, o no dice que es parcial |
| 2 | Mirar las propuestas | 4, todas pendientes: plancha 12 m2; anclaje sin cantidad ni unidad; pintura con «1,250» sin interpretar; plancha 15 m2. Nada de la hoja oculta. El 9999 puede verse en la evidencia, nunca como dato propuesto | aparece una cantidad o unidad que el archivo no trae, o un precio en una propuesta |
| 3 | En el análisis, **Agregar al borrador** sin haber revisado | «No hay propuestas aceptadas o corregidas.» | entra algo |
| 4 | Aceptar las dos planchas y el anclaje; en la pintura **Corregir** cantidad a `1250`. Marcar el reconocimiento de lectura parcial | Cada decisión queda en **Historial** con persona y hora | permite decidir sin el reconocimiento |
| 5 | **Agregar al borrador** | 3 partidas (plancha 12 m2, anclaje vacío, pintura 1250 gal) y aviso de contradicción: 12 frente a 15; queda escrita en «Información faltante» | suma o reemplaza cantidades, o la contradicción no queda visible |
| 6 | **Agregar al borrador** otra vez | Nada se duplica | aparece una partida repetida |
| 7 | **Guardar análisis** | «Versión N creada como borrador»; cada partida muestra «Origen en el documento» y bajo el formulario se ve el origen del texto | se guarda sin origen |
| 8 | Guardar sin cambiar nada | «Sin cambios» | crea otra versión |
| 9 | Recargar la página y abrir la solicitud | Mismos datos y orígenes, también en el historial de versiones | se pierde un origen |
| 10 | Cambiar el anclaje a **Rechazar** y pulsar **Agregar al borrador** | Avisa que «ahora está rechazada»; no borra nada solo | no avisa |
| 11 | Editar cualquier campo y guardar | Se niega: algo viene de una propuesta que ya no está aceptada; el borrador no se pierde. Al quitar el anclaje, guarda | guarda con el origen rechazado |
| 12 | Revisar «2. Cotización económica» | Las partidas no traen precio ni decisión de precio | aparece 9999 o cualquier precio |
| 13 | Antes de cotizar, revisar «Información faltante» | La nota «Conflicto por resolver…» **se imprime en el PDF del cliente**: resolverla o reescribirla | — |
| 14 | Generar PDF y Excel de una versión de cotización ficticia | Usan el análisis guardado de esa versión; mismo formato de siempre; la procedencia sigue en el análisis | toman texto sin guardar |

## 6. Recorrido del `.txt`

Tres propuestas: servicio solicitado, alcance y requisito técnico. Aceptar, **Agregar al borrador**, guardar y recargar. PASS: cada texto muestra su archivo y línea; si se edita una línea y se guarda, esa línea deja de mostrar origen (ya no es lo que decía el documento); los campos ya escritos no se reemplazan.

## 7. Rechazos que deben probarse

| Caso | PASS |
|---|---|
| Otro adjunto de la misma organización | la solicitud se rechaza; ningún trabajo nuevo |
| Usuario que no es propietario | no puede pedir la lectura |
| Imagen (`.png`) | «No elegible»; no hay botón de lectura |
| Repetir la solicitud | no se crea un segundo trabajo |
| `SELECT romax_extract_private.stop_reading('fin de prueba');` y volver a pedir | se rechaza |

Los casos que no conviene provocar en producción (archivo de prueba antivirus, antivirus caído o colgado, bytes alterados, lector que excede memoria o tiempo, concurrencia, cruce entre dos organizaciones) se ejecutan en CI con base, Storage, ClamAV y contenedores reales: `scripts/qa/romax_attachment_joint_e2e.py` y `romax_attachment_services_e2e.py`. No se prueban aquí.

## 8. Cerrar y detener (siempre, también si algo falla)

1. `SELECT romax_extract_private.stop_reading('motivo');`
2. Parar los servicios y revocar sus credenciales.
3. Quitar las variables del sitio y volver a desplegar.
4. Anotar resultados por número de paso, versiones guardadas, costo y registros. Los registros de prueba no se borran.

**Resultado del ensayo:** PASS solo si todos los pasos de las secciones 5 a 7 pasan. Cualquier FAIL: cerrar, anotar y no pasar a un documento real.

## 9. Deshacer (solo con orden expresa y copia previa)

`20261225120000` se revierte con su archivo de `supabase/rollback/` (se niega si ya hay orígenes guardados) y **siempre antes** que `20261224120000`. El resto, según `ROMAX_ADJUNTOS_REVERSION.md`. Ninguna reversión se probó en Cloud.

## 10. Límites conocidos

- Sin OCR: imágenes y PDF escaneados no se leen.
- Las propuestas de «Plazos y recursos» no tienen origen estructurado ni revisión auditada por propuesta.
- El navegador real contra el proyecto real se prueba recién en este ensayo.
- Las alertas de los servicios solo salen a su registro; ninguna persona recibe aviso.
