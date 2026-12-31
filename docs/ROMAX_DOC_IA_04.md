# ROMAX DOC-IA — del documento al análisis, barreras y decisiones

Estado: **NO-GO para documentos reales.** Sin despliegue, migraciones, worker, Gemini ni datos reales.

## 1. Qué conecta este incremento

Documento → lectura → propuesta con evidencia → revisión humana → **borrador** del análisis → el usuario guarda una versión nueva → cotización (lee el último análisis guardado).

En «Expediente de cotización», con `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED` (apagada), el botón «Agregar al borrador»:

- copia solo propuestas aceptadas o corregidas, de la última ejecución de cada documento;
- solo agrega: no reemplaza el servicio solicitado ni cantidades ya escritas; los conflictos se listan;
- anota en cada partida documento, ubicación y revisión de origen;
- no asigna precios ni recursos del catálogo; no guarda por sí mismo.

El historial se conserva: `romax_save_opportunity_analysis_v2` crea una versión y marca la anterior como reemplazada.

## 2. Qué falta para la cotización

| Falta | Detalle | Requiere |
|---|---|---|
| Estado de precio por partida | global / valorizada / por revisar. Hoy solo se muestra en «Plazos y recursos»; el análisis y la cotización no tienen ese campo | migración |
| Conservar precios al crear versión | la cotización relaciona precios por `analysis_item_id`; una versión nueva del análisis tiene identificadores nuevos y los precios se vuelven a ingresar | regla de correspondencia y revisión |
| Origen estructurado | hoy va como texto en la especificación; la columna `source_reference` existe pero la función de guardado no la recibe | migración |
| Personal, días y herramientas | se proponen para consulta; no tienen decisión guardada ni pasan al análisis | categorías nuevas y migración |
| Plazos | se muestran con sus contradicciones; se fijan a mano en la ficha | observación de plazo desde adjunto (PRI-01B) |

Los precios que aparezcan en plantillas o documentos **no son tarifas vigentes** y no se copian.

## 3. Formatos por cliente (ejemplo: Cassinelli)

El sistema tiene un solo formato de cotización en PDF. Un formato particular como el de Cassinelli requeriría:

1. elegir la plantilla según el cliente;
2. secciones propias (materiales o requerimiento, aclaraciones técnicas, totales, condiciones de venta);
3. datos de cabecera: tienda, sede, número de ticket y contacto;
4. condiciones editables por cotización: validez, forma de pago, garantía y plazo de entrega;
5. una hoja interna de costos (mano de obra por categoría y días, equipos, herramientas, consumibles, movilización, gastos generales y utilidad), separada de lo que ve el cliente;
6. si se exige entregar Excel, un exportador que respete la plantilla.

## 4. Barreras antes de usar documentos reales

### 4.1 Descarga de adjuntos sin escanear
La interfaz y la función permiten al propietario descargar un adjunto conservado sin antivirus, tras confirmar el riesgo. El código exige dos condiciones: una compilación que apunte a `romax-gmail-connection-qa` y `ROMAX_GMAIL_ATTACHMENT_UNSCANNED_ENABLED=true` en el servidor. **No se verificaron los valores vigentes en producción.**
Propuesta: (a) confirmar ambos valores; (b) si está activa, apagarla hasta que exista escaneo, o aceptarla por escrito como excepción temporal solo para el propietario, con fecha de fin.

### 4.2 La cola no exige constancia de escaneo

> Actualización 2026-12-18: resuelto en el repositorio por #217 (sin aplicar en Cloud). Ver `ROMAX_ADJUNTOS_ESTADO.md`. El texto siguiente describe la situación anterior.
`romax_extract_private.source()` admite `scan_status='pending'` y nada comprueba que un antivirus haya revisado esos bytes. Encolar, reclamar y cerrar son solo de `service_role`, así que hoy depende de que ningún worker exista.
Propuesta: migración posterior a `20261216170000` con una constancia inmutable ligada a organización, adjunto, SHA-256, tamaño, motor y fecha de firmas; `claim` y `finish` la exigen y caduca a las 48 horas. El emisor tiene identidad propia y no puede leer resultados.

### 4.3 Entorno aislado y firmas
Falta: imagen fijada por digest y sin vulnerabilidades críticas, host sin red de salida para el lector, credenciales de un solo objeto, límites de CPU, memoria y tiempo, actualización autenticada de firmas (al menos diaria), bloqueo si superan 48 horas, alertas y borrado de temporales. CI demuestra la lógica en un runner, no la seguridad del destino.
Propuesta: un host dedicado y pequeño, separado de otros sistemas, con `freshclam` programado; antes de contratarlo, ROMAX aprueba proveedor y presupuesto mensual.

## 5. Decisiones que necesita ROMAX

1. Descarga sin escanear: apagar o aceptar temporalmente (recomendado: apagar).
2. Proveedor y presupuesto del entorno aislado.
3. Qué fecha manda si correo y documento difieren (recomendado: siempre decide una persona).
4. Qué partidas son globales y cuáles se valorizan una por una.
5. Qué clientes exigen formato propio y en qué archivo se entrega (PDF o Excel).
6. Si los documentos pueden enviarse a un proveedor de IA (hoy: no). El borrador asistido
   (`ROMAX_QUOTE_ASSIST.md`) queda cerrado hasta que exista esa decisión.

## 6. Antes de activar

Subir la versión del lector (`parser_version`), porque sus reglas cambiaron, y medir con documentos sintéticos guardados desde Microsoft Office: CI solo usa LibreOffice.
