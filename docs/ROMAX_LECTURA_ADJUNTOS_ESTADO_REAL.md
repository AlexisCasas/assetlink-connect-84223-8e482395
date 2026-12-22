# ROMAX · Lectura de adjuntos: estado real y camino al primer adjunto (2026-12-22)

> **Actualización 2026-12-22:** el estado de Cloud cambió después de esta nota. Ver `ROMAX_ADJUNTOS_ENSAYO_FICTICIO.md`.

Verificado en el repositorio (`productization/mvp` = `5d9f8b8`), en Supabase (`hplchnsseylngjopgbtl`, us-west-2, solo lectura) y en Vercel. Sustituye a las notas anteriores en lo que difieran (`ROMAX_ADJUNTOS_ESTADO.md` dice «no hay despachador»: ya existe).

## Qué está fusionado en `productization/mvp`
- Lectores aislados (TXT, DOCX, PDF con texto, XLSX), cola de extracción, revisión humana por propuesta, evidencia literal, pantallas `RequestDocuments` → `RequestExtraction` → `ExtractionReview` / `DocumentDataReview`, y «Agregar al borrador» (`DocumentAnalysisImport`).
- Ruta única de procesamiento y tres servicios separados: escáner (`scanner_service.py`), lectura/despachador (`worker_service.py`, clase `Dispatcher`) y lanzador de contenedores (`box_service.py`). Probados en CI con ClamAV real y contenedores reales, sobre una base local desechable (`romax-attachment-joint-qa.yml`).
- Nota: los PR apilados de la cadena (#139–#152, #204–#212) siguen abiertos en GitHub como borradores, pero su contenido ya está en `mvp` por la integración; no hay que fusionarlos.

## Qué está en producción (Supabase / Vercel)
| Pieza | Estado |
|---|---|
| Migraciones 4E (cola, texto, evidencia, revisión humana) | aplicadas |
| Funciones `romax_extract_enqueue/claim/finish/read_*/review_human` | existen |
| `scan_receipts`, `scan_route`, `read_requests`, `worker_identity`, `reader_access`, `api_identities` (6 migraciones) | **NO aplicadas** |
| `romax_extract_request_read` (pedir lectura de un adjunto) | **no existe** en Cloud |
| Roles `romax_scanner`, `romax_scan_api`, `romax_work_api`, `romax_reader` | **no existen** |
| Interruptor de lectura por organización (`romax_extract_private.reading_switch`) | sin filas: la lectura se rechaza |
| `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED` / `…_REQUEST_ENABLED` | **no están en producción** (solo en Preview de ramas viejas): las pantallas están apagadas |
| Host del escáner/lectura/contenedores, ClamAV, credenciales | **no existen** |
| Adjuntos hoy | 9 registros (metadatos, cuarentena, 1 «liberado sin escanear»); ninguno se lee |
Tampoco aplicadas (ajenas a adjuntos): `priority_and_quote_sent`, `responsible_and_not_quoted`.

## Formatos
Se leen: XLSX, DOCX, PDF con texto, TXT (hasta 10 MB). **No se leen: imágenes (PNG/JPG) ni PDF escaneado: no hay OCR.** Un PDF sin texto termina con el aviso «sin texto recuperable / posible OCR». En PDF las tablas se leen como texto sin columnas. Agregar OCR sería un trabajo nuevo (lector propio o proveedor externo) y hoy no está previsto.

## Recorrido y qué parte existe
| Paso | Existe | Falta |
|---|---|---|
| 1. Elegir un adjunto de la solicitud | sí (pantalla apagada) | encender banderas y aplicar `read_requests` |
| 2. Preparar y leer (escaneo, constancia, contenedor sin red) | sí, solo en CI | host, ClamAV y credenciales en un entorno de pruebas |
| 3. Mostrar alcance, partidas, cantidades, unidades, plazos, condiciones con su origen, y lo no leído | sí | — |
| 4. Revisión humana: aceptar, corregir, rechazar (queda quién y por qué) | sí | — |
| 5. Agregar al borrador sin reemplazar lo escrito; complementar con referencias históricas | sí; **nuevo:** la partida conserva su origen estructurado en el documento | aplicar migración nueva y bandera |
| 6. Precios por el flujo existente (tarifa o decisión manual); nada se copia | sí | — |

## Qué se completó en esta rama (DOC-ORIGIN-01)
1. **Origen en el documento, guardado.** Antes el origen era solo texto en la especificación. Ahora cada partida tomada de una propuesta guarda `source_reference` = `{documento, ejecución, propuesta, revisión, decisión, hoja/celdas}`. La base (`origin_is_reviewed`, dentro de `romax_save_opportunity_analysis_v3`) solo lo acepta si esa propuesta es de esta solicitud y una persona la aceptó o corrigió; pendientes, rechazadas, de otro archivo, de otra solicitud o de otra organización se rechazan.
2. **Prueba integrada con base real** (`scripts/qa/romax_attachment_joint_e2e.py`, función `review_to_analysis`): sube un XLSX sintético, lo escanea con ClamAV real, lo lee en contenedor real, y luego, con una sesión de persona: lista propuestas, acepta/corrige/rechaza, guarda el análisis con orígenes, comprueba que lo escrito a mano queda, que lo rechazado/pendiente/ajeno es refutado, que repetir el guardado no cambia nada y que no hay decisiones de precio ni cotizaciones.
3. **Prueba del lado de la aplicación** (`tests/romax-attachment-journey.test.ts`): formatos elegibles (imagen no), estados, límites de lectura, revisión → borrador, origen sin precios, y convivencia con la referencia histórica en cualquier orden.
4. Bandera nueva `VITE_ROMAX_DOCUMENT_ORIGIN_ENABLED` (apagada): el origen documental solo se envía cuando la migración ya está aplicada.

## Real y simulado en las pruebas
| Real (en CI, máquina desechable) | Simulado o forzado |
|---|---|
| Postgres, Auth, API, Storage de Supabase locales; todas las migraciones | Gmail y la descarga del adjunto (el guion sube el archivo) |
| ClamAV con firmas oficiales; EICAR | El despachador (se llama la ruta directamente) |
| Cuatro contenedores lectores sin red, 256 MB | La pantalla (mismas funciones que llama la app, sin navegador; la lógica de pantalla se prueba aparte con datos ficticios) |
| Revisión humana y guardado con sesión real | Recibo vencido y firmas viejas (se fuerzan) |
No prueba: red/credenciales de un entorno alojado, concurrencia entre varios trabajadores, ni calidad del antivirus frente a amenazas reales.

## Camino más corto al primer adjunto real
1. Decidir proveedor, región, tope de gasto y responsable (sección siguiente).
2. Crear un proyecto Supabase **de pruebas** (los Preview hoy apuntan a producción) con las migraciones, la marca de pruebas y sin datos de clientes.
3. Montar el host y recorrer con archivos sintéticos: EICAR bloqueado, firmas vencidas, archivo cambiado, escáner caído, otra organización.
4. Revisión de seguridad por alguien distinto de quien lo construyó.
5. Autorización expresa de ROMAX para **un** documento concreto; primero en pruebas, luego (decisión aparte) en producción: aplicar las 6 migraciones, crear roles, interruptor por organización, banderas, y leer solo ese adjunto.

## Propuesta de infraestructura (a confirmar; nada contratado)
- **Servidor dedicado de 8 GB** solo para esto (ClamAV necesita ≥3 GB): referencia anterior ≈ €8,49/mes (Hetzner CX33) + IPv4 ≈ €0,50, en cifras de fuentes secundarias que hay que confirmar. Alternativa si nadie en ROMAX operará servidores: Vercel Sandbox, ≈ USD 3–4 al mes para unos 500 documentos de 2 minutos, dentro del crédito del plan Pro (supuesto, no medido).
- **Región:** la misma de Supabase (us-west-2, Oregón) o cercana en Estados Unidos (costa oeste); si ROMAX exige residencia de datos distinta, decidirlo antes.
- **Proyecto Supabase de pruebas:** gratis dentro del límite del plan; confirmar que el límite de proyectos de la organización lo permite.
- **Responsable requerido:** una persona con nombre que aplique parches, reciba alertas (antivirus caído, firmas atrasadas, trabajos detenidos), rote credenciales y apruebe cada documento real. Sin ella, no activar.

## Publicación y reversión
| Paso | Quién | Reversión |
|---|---|---|
| 1. Fusionar el PR (código con banderas apagadas) | persona con GitHub | `revert` del merge |
| 2. Aplicar `20261224120000_romax_document_origin.sql` (archivo único; nunca `db push`) | con autorización | `supabase/rollback/20261224120000_romax_document_origin.sql` (restaura v3 anterior; antes apagar la bandera) |
| 3. Crear `VITE_ROMAX_DOCUMENT_ORIGIN_ENABLED=true` y desplegar | con autorización | borrar la variable y redesplegar |
No habilita lectura de adjuntos: las migraciones de lectura (6) y las banderas de extracción son otra decisión.
