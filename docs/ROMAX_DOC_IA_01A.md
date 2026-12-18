# ROMAX DOC-IA-01A — inventario, reutilización selectiva y entrada aislada

Fecha: 2026-12-16. Base: `productization/mvp` en `5bc1403`. Diseño de referencia: PR #204.

**Estado: NO-GO para documentos reales.** Este incremento no despliega, no aplica migraciones, no habilita banderas, no llama a Gemini ni a otro proveedor y no lee adjuntos reales. Todas las pruebas generan sus propios archivos sintéticos.

## Conclusión

1. Los lectores de PDF, XLSX, DOCX y TXT **ya están en la rama productiva** (entraron con #153). No había que portarlos desde #152.
2. De #152 solo faltaban el cliente antivirus y la cadena "antivirus → lector aislado → validación de salida". Se portan aquí, apagados.
3. Los lectores son deliberadamente estrictos: rechazan rasgos corrientes de Word, Excel y PDF. Hoy es probable que muchos documentos de oficina normales queden como "no compatible". Es la brecha principal antes de que los adjuntos aporten algo.
4. No existe ningún camino para que los adjuntos aporten **plazos**: no hay categoría de plazo en el lector, el contrato ni la base.

## 1. Inventario

### Estado de los PR

| PR | Contenido | Estado |
|---|---|---|
| #144–#150 | Cola durable, broker, lectores, revisión humana | Abiertos como PR; su código llegó a `productization/mvp` por #153 |
| #151 | Plan maestro | Fusionado |
| #152 (`ee8872b`) | Antivirus, emisor previo, puertos de prueba, imagen candidata | Abierto, **no integrado** |
| #153 | Integración de #132–#150 | Fusionado |
| #157 | Cotización V2 y PDF corporativo | Fusionado |
| #204 | Diseño DOC-IA-00 y aclaraciones | Abierto |

### Ya en la rama productiva

| Pieza | Ubicación | Observación |
|---|---|---|
| Lectores | `workers/romax-extraction/{pdf,xlsx,text}_reader.py` | Subconjuntos conservadores; sin OCR ni recálculo |
| Contratos de salida | `{pdf,xlsx,text}_contract.py` | Validan la respuesta fuera del contenedor |
| Aislamiento | `broker.py`, `probe.py`, `Dockerfile*` | Contenedor sin red, solo lectura, 256 MB, 60 s; solo CI |
| Brokers sintéticos | `{xlsx,pdf,text}_broker.py` | Exigen `enabled=True` y hashes de fixtures |
| Base de datos | migraciones `20261128220000` a `20261128224733` | Trabajos, leases, evidencia, candidatos y revisión |
| Permisos | RPC `romax_extract_*` | Encolar, reclamar y cerrar solo `service_role`; el usuario solo lee y revisa |
| Interfaz | `RequestExtraction.tsx`, `ExtractionReview.tsx`, `romaxExtraction*.ts` | Muestra estados y evidencia; no inicia extracciones. Tras `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED` |
| CI de lectores | job `extraction-sandbox` de `romax-r3-gmail-oauth-qa.yml` | Construye las imágenes y prueba los cuatro formatos |

No se verificó el estado actual de Cloud ni de Vercel. El documento de #152 (2026-12-04) indica que las migraciones 4E.1–4E.4C estaban aplicadas en Cloud y la de #152 no; debe confirmarse antes de cualquier operación. No se identificó ningún worker desplegado.

## 2. Reutilización selectiva desde #152

| Pieza de #152 | Decisión | Motivo |
|---|---|---|
| `clamav_guard.py` | **Portado sin cambios** | Cliente local, falla cerrado, sin dependencias externas |
| `test_clamav_integration.py` | **Portado sin cambios** | ClamAV real y EICAR (cubre parte de G02) |
| `qa_secure_pipeline.py` | **Adaptado** como `secure_pipeline.py` | Añade apagado por defecto, control de firma del archivo y resultados compatibles con la base |
| `pilot_attestor.py`, `pilot_cloud_source.py` | No (01C) | Falta el plano de control que autorice y emita; el origen lleva fijo el host del proyecto Cloud |
| `qa_queue_bridge.py`, `qa_supabase_ports.py`, `romax_local_transport.sh` | No (01C) | Dependen de los recibos de reintento de la migración de #152 |
| Migración `20261203233000` | No (01C) | Redefine `source()` y `finish()`; su fecha es anterior a migraciones ya presentes en la rama y habría que rehacerla. Sus ideas (constancia de escaneo y recibos idempotentes) deben recuperarse |
| `Dockerfile.vercel`, `test_image_synthetic.py`, workflows de imagen | No (01B) | La imagen no superó el control de vulnerabilidades y el registro quedó bloqueado por OIDC |
| Función `romax-gmail-connection-pilot-qa`, cambios de interfaz y `config.toml` | No | Toca Gmail y configuración de despliegue; fuera de alcance |
| Documentos de #152 | No | Quedan como evidencia histórica en su rama |

## 3. Qué se añade

`secure_pipeline.read_document()`: habilitación explícita → lista de hashes sintéticos → tamaño y SHA-256 → antivirus → primeros bytes frente al tipo declarado → lector en contenedor → contrato de salida. No tiene escáner ni ejecutor por defecto, el proceso anfitrión nunca interpreta el archivo y ningún módulo del producto lo importa.

CI `romax-doc-ia-01a.yml`: un job con las cuatro imágenes (compuertas, protocolo de clamd simulado, archivos hostiles y compatibilidad) y otro con ClamAV real.

| Caso hostil | Resultado exigido |
|---|---|
| Corrupto o truncado | `unsupported`, sin evidencia |
| Mayor de 10 MiB | `limit`, sin escanear ni leer |
| Bomba de compresión (ZIP y flujo PDF) | `limit` |
| Macros, JavaScript en PDF, tipo con macros renombrado | `unsafe_structure` |
| Cifrado | rechazado |
| Tipo falso | el lector no llega a ejecutarse, o el contenedor lo rechaza |
| Sin texto | `no_text` |
| EICAR, escáner caído, firmas vencidas, respuesta rara | el lector no se ejecuta |
| Instrucciones dentro del documento | quedan como texto literal |

## 4. Matriz de compatibilidad

"Rechazado" se comprueba con variantes sintéticas en `CompatibilityMatrixTests`. La frecuencia en documentos reales **no se midió**.

| Formato | Se lee hoy | Rechazado hoy |
|---|---|---|
| PDF | Texto, `xref` clásico, sin comprimir o Flate, hasta 100 páginas | Anotaciones (incluye enlaces), metadatos XMP, guardado incremental; por código, también `ObjStm`/`xref` comprimido (habitual desde PDF 1.5), formularios y cifrado. Escaneados: sin texto (no hay OCR) |
| XLSX | Hasta 20 hojas con encabezados reconocidos | `calcChain.xml`, ajustes de impresora, nombres definidos (áreas de impresión), validación de datos; por código, también dibujos, hipervínculos, formato condicional, tablas y `extLst` |
| DOCX | Párrafos y tablas simples | Encabezados y pies, hipervínculos, imágenes (logos), notas, propiedades personalizadas; por código, también control de cambios, campos y controles de contenido |
| TXT | UTF-8 o UTF-16 | Binarios y caracteres de control |

Además, las propuestas salen solo de encabezados explícitos en español; las tablas de DOCX quedan como evidencia sin propuesta.

Relajar estas reglas amplía la superficie de ataque y no se hace aquí. Orden sugerido para un incremento propio: ignorar (sin interpretar) partes inertes como encabezados, imágenes, `calcChain` y metadatos; después admitir `ObjStm` con los mismos límites de expansión. Cada relajación necesita su prueba hostil.

## 5. Barreras de seguridad pendientes

1. **Escaneo no conectado.** La función `source()` de la base admite archivos con `scan_status='pending'` y no exige constancia. No conectar ningún worker real a las RPC actuales.
2. **Descarga sin escanear.** La interfaz ofrece descargar adjuntos `quarantined`/`released_unscanned` (`canDownloadUnscanned`). D03 del diseño pide lo contrario: el propietario debe decidir si se mantiene.
3. Emisor de constancias con identidad propia, ligado a hash, tamaño, versión, organización y lease.
4. Capacidad de lectura de un solo objeto, con caducidad; el lector sin credenciales ni red.
5. Validación estructural previa, y aislamiento definitivo. El contenedor de CI no demuestra la seguridad del entorno de destino.
6. Actualización autenticada de firmas y bloqueo si superan 48 horas.
7. Recuperación, reintentos idempotentes, auditoría sin contenido, retención y borrado.
8. Privacidad y aprobación expresa antes de enviar cualquier contenido a Gemini.
9. La imagen base `python:3.12-slim-bookworm` se resuelve a un digest en cada ejecución de CI; para operar debe fijarse y analizarse.
10. La lista de hashes sintéticos es una guarda contra el uso accidental, no autorización: la elige quien llama.

## 6. Dependencias

| Dependencia | Versión | Licencia | Uso |
|---|---|---|---|
| pypdf | 7.2.0, fijada con hash (PyPI ofrece 7.4.0; OSV no listaba avisos para 7.2.0 el 2026-12-16) | BSD-3-Clause | Lector PDF |
| Python (`zipfile`, `expat`) | 3.12 en imágenes | PSF | XLSX, DOCX, TXT |
| ClamAV y firmas oficiales | la del repositorio del runner (no fijada) | GPL-2.0 | Antivirus, proceso aparte |
| Docker Engine | la del runner | Apache-2.0 | Aislamiento de CI |

No se añade ninguna dependencia al frontend ni a Supabase.

## 7. Costos pendientes

No se contrató ni aprovisionó nada, y no se conoce el plan ni el consumo efectivo del proyecto.

- Vercel Sandbox (candidato, no decidido), [tarifas](https://vercel.com/docs/sandbox/pricing) consultadas el 2026-12-16, página fechada 2026-09-10, región `iad1`, Pro/Enterprise: USD 0,128 por hora de CPU activa, USD 0,0212 por GB-hora de memoria, USD 0,60 por millón de creaciones, USD 0,08 por GB-mes de snapshots; Pro incluye un crédito mensual de USD 20. Otras regiones difieren.
- Sin estimar: registro de la imagen, transferencia, actualización de firmas, host alternativo, Storage y base, Gemini documental (presupuesto separado, D08) y tiempo de revisión humana.
- GitHub Actions: este CI usa runners estándar en un repositorio público.

## 8. Qué falta para que los adjuntos aporten plazos, alcance y materiales

### Común a los tres
1. 01B: imagen verificada y entorno aislado, con costo aprobado.
2. 01C: constancia de escaneo, capacidad por objeto, adaptador de cola y migración nueva (fechada después de las actuales).
3. Selección manual de un documento por el propietario; hoy la interfaz no puede iniciar la extracción.
4. Compatibilidad suficiente (sección 4), medida primero con documentos sintéticos producidos por Word, Excel y exportadores PDF reales.
5. QA y piloto individual autorizado.

### Plazos
- Nueva categoría con fecha, hora, tipo (entrega de cotización, visita, ejecución) y marca explícita/inferida/ausente: cambia lector, contrato, `CHECK` de `candidates.kind`, validación SQL e interfaz.
- Debe entrar como **observación de plazo `pending`** en el circuito que ya usa la ficha, nunca como plazo vigente. El diseño PRI-01A.1 (#206) lo deja para PRI-01B.
- Contradicciones correo/adjunto visibles; ROMAX define qué plazo ordena la prioridad.

### Alcance
- El lector ya propone alcance, exclusiones, requisitos, entregables y consultas bajo encabezados explícitos. Falta el puente desde una propuesta **aceptada** hacia una versión nueva del análisis técnico, sin sobrescribir la anterior.
- Para TDR sin esos encabezados haría falta IA (02), sujeta a aprobación.

### Materiales
- XLSX ya propone partidas con descripción, cantidad, unidad y especificación; PDF y DOCX no extraen tablas.
- Falta: distinguir material de servicio, puente hacia las partidas del análisis y la cotización con confirmación humana, y correspondencia con el catálogo. Nunca inventar cantidades ni precios.

## Límites de esta entrega

- Sin documentos reales: no hay medida de cobertura ni de precisión.
- Sin prueba contra Storage, cola o Cloud, ni contra el entorno de destino.
- No hay reversión necesaria en producción: nada del producto cambia.
