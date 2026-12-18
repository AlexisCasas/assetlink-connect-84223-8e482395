# Adjuntos ROMAX — ruta única de procesamiento

Fecha: 2026-12-18. Candidato solo en repositorio, sobre #218. **No autoriza documentos reales.** Sin Cloud ni despliegue.

## Recorrido

`workers/romax-extraction/attachment_pipeline.py` es la única ruta. Reemplaza a los tres brokers de cola y usa `secure_pipeline` como paso de lectura.

| Paso | Quién | Comprobación |
|---|---|---|
| 1. Saber qué archivo toca | emisor (`romax_scanner`) | trabajo en cola, dueño vigente, origen sin cambios |
| 2. Escanear y certificar | emisor | SHA-256 y tamaño de los bytes escaneados; firmas de menos de 48 h |
| 3. Tomar el trabajo | worker (`service_role`) | la base exige constancia vigente, no revocada, sin detección |
| 4. Antes de leer | worker | vuelve a leer el objeto, compara tamaño y SHA-256, consulta la constancia |
| 5. Leer | contenedor | sin red, solo lectura, 256 MB, 60 s; salida validada fuera |
| 6. Antes de guardar | worker | vuelve a leer y comparar el objeto y a consultar la constancia |
| 7. Guardar | base | el disparador exige la constancia dentro de la misma transacción |

Una detección cierra los trabajos en cola de ese archivo. Una constancia limpia se puede revocar; una detección no.
Los lectores pasan a `*-restricted-v2`.

## Si alguien tiene acceso al servidor

La base protege **qué se guarda**, no lo que haga quien controla la máquina que procesa.

| Con este acceso | Puede | No puede |
|---|---|---|
| Credencial del worker (`service_role`) | en Supabase es muy amplia: leer y cambiar datos y archivos del proyecto | emitir constancias; publicar extracción sin constancia vigente |
| Credencial del emisor | certificar cualquier archivo elegible sin haberlo escaneado | leer resultados o tomar trabajos |
| Ambas credenciales o root en el host | certificar y publicar contenido falso, leer bytes, llamar a los lectores directamente, sustituir el antivirus o las imágenes | borrar o editar constancias ya emitidas con esas credenciales |
| Dueño de la base | desactivar los controles | — |

La separación entre emisor y worker **solo vale si viven en procesos, usuarios y secretos distintos**. Hoy no existe ningún host, así que no está demostrada. Que CI pase demuestra las reglas en una máquina desechable, no que un entorno sea seguro.

Medidas pendientes: sin acceso interactivo al host; emisor y worker separados; credenciales cortas y rotables; un rol de worker más limitado que `service_role`; imágenes fijadas por digest y analizadas; registro de accesos fuera del host.

## Riesgos que siguen

- La base confía en el emisor: no puede comprobar que haya escaneado.
- El antivirus no detecta todo; los lectores pueden tener fallos y el contenedor no es una frontera absoluta.
- Entre la última comprobación y el guardado, el objeto podría cambiar en Storage. La base compara el tamaño y el registro, no vuelve a calcular el SHA-256.
- Una detección durante la lectura impide guardar, pero el archivo ya se abrió dentro del contenedor.
- Revocar o detectar después de guardar no oculta propuestas ya publicadas.
- La lista de archivos sintéticos permitidos la elige quien llama: evita accidentes, no autoriza.
- Si el emisor escanea y el trabajo no se toma, queda en cola hasta que alguien lo reintente o cancele. No hay despachador ni alertas.

## Conexión con la aplicación (por construir)

1. En `RequestDocuments`, el propietario elige **un** adjunto y confirma el riesgo.
2. Una función autenticada toma el usuario de la sesión y llama a `romax_extract_enqueue`; el navegador nunca llama a la cola con `service_role`.
3. Un despachador ejecuta esta ruta, un trabajo a la vez.
4. `RequestExtraction` muestra en cola, leyendo, listo o rechazado y el motivo.
5. `ExtractionReview` muestra la evidencia; una persona acepta, corrige o rechaza.
6. «Agregar al borrador» lleva solo lo aceptado al análisis; guardar crea una versión nueva.

## Qué falta para probar un adjunto real

1. Decidir proveedor, región, presupuesto y responsable del entorno.
2. Montar host, antivirus con actualización de firmas e imágenes analizadas; probar bloqueo y borrado.
3. Crear la credencial de `romax_scanner` (hoy no puede iniciar sesión).
4. Escribir los adaptadores reales de cola, emisor y Storage; hoy solo existen en pruebas.
5. Reemplazar la lista sintética por la autorización del propietario para ese adjunto.
6. Aprobar y aplicar en Cloud las migraciones `20261218180000` y `20261218190000`, verificando antes las de 4E.
7. Construir los pasos 1–3 de la sección anterior y activar la pantalla de revisión.
8. Confirmar que la descarga sin escanear esté apagada y definir retención.
9. Ensayo completo con archivos sintéticos en ese entorno.
10. Autorización expresa de ROMAX para un documento concreto.
