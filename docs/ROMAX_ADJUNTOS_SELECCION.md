# Adjuntos ROMAX — selección, estados y revisión

Fecha: 2026-12-18. Candidato sobre #219. Solo datos sintéticos. **Apagado.** Sin Cloud ni despliegue.

## Qué se reutiliza y qué se añade

Se reutilizan `RequestDocuments`, `RequestExtraction`, `ExtractionReview` (aceptar, corregir, rechazar, historial), `DocumentDataReview`, `DocumentAnalysisImport` y la cola de extracción.

Nuevo: la función `romax_extract_request_read`, el botón para pedir **un** adjunto, los estados y avisos, y `DocumentDataImport` para llevar al borrador plazos de ejecución, alcance y recursos marcados.

## Apagado en dos sitios

1. Aplicación: `VITE_ROMAX_EXTRACTION_REQUEST_ENABLED` (y `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED` para ver la sección).
2. Base: sin fila en `romax_extract_private.reading_switch` la solicitud se rechaza. Ningún rol de la aplicación puede crearla.

## Estados

| Trabajo | Se muestra |
|---|---|
| en cola | Pendiente de escaneo |
| en curso | En procesamiento |
| completado o parcial | Listo para revisar |
| no compatible o rechazado | Rechazado |
| fallo técnico o cancelado | Error |

«Pendiente de escaneo» incluye un escáner caído o un trabajo que nadie ha recogido: hoy no hay despachador ni alertas. Un rechazo por virus y uno por estructura comparten el mismo motivo.

## Controles

El navegador solo envía qué archivo quiere. La base comprueba dueño activo, organización, origen y formato, elige el lector y rechaza archivos con detección. Pedir la lectura no emite constancia: sin ella el trabajo no se puede tomar ni guardar.

## Límites de la revisión

- Las propuestas del lector guardan quién las aceptó o corrigió.
- Los datos detectados (plazos, recursos) se marcan y corrigen en pantalla: esa revisión **no queda auditada**; el rastro es la versión del análisis que la persona guarde y el origen anotado en cada partida (el alcance y el plazo de ejecución no lo anotan).
- El plazo para cotizar y la visita se registran en la ficha, no en el análisis.
- Sin OCR; en PDF las tablas no conservan columnas. No se copian precios.

## Qué falta para probar el recorrido completo de forma segura

1. Un entorno de pruebas separado de producción (hoy los Preview usan la base de producción), con base propia.
2. Aplicar allí las migraciones `20261218180000`, `20261218190000` y `20261218200000`.
3. Host aislado con antivirus, contenedores, credencial del emisor y despachador; adaptadores reales de cola y Storage.
4. Cargar archivos sintéticos, encender los dos interruptores solo allí y recorrer: solicitar, escanear, leer, revisar, agregar y guardar.
5. Repetir con virus de prueba (EICAR), archivo modificado, escáner caído y usuario de otra organización.
