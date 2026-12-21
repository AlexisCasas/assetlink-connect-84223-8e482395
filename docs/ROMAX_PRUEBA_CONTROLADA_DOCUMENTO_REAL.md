# ROMAX — camino más corto a una prueba controlada con un documento real

Fecha: 2026-12-21. Sin documentos reales procesados, sin Cloud nuevo, sin servicios contratados. Solo cifras agregadas: el detalle por código y proveedor no se publica en este repositorio.

## 1. Conciliación del libro de precios con las tarifas registradas (solo lectura)

Herramienta: `src/components/provider/romaxPriceReconcile.ts` (función pura, probada con filas sintéticas en `tests/romax-document-price-reconcile.test.ts`). Clasifica cada fila del libro; no escribe, no aprueba y no cambia ninguna tarifa.

Resultado sobre las 245 filas del libro con costo:

| Categoría | Filas | Qué significa |
|---|---|---|
| Coinciden | 229 | mismo costo (redondeado) y la fórmula estándar da el precio del libro |
| Redondeo de costo | 6 | el libro guarda hasta 6 decimales de costo; One Facility guarda 2. El precio sin IGV difiere en 0,01 |
| FII excepcional | 3 | el precio del libro no sigue la fórmula estándar: el líder comercial fijó otro margen. One Facility no guarda ese margen |
| Versiones en conflicto | 2 | hay varias versiones con la misma fecha y costos distintos; la vigente coincide con el libro, las otras son borradores |
| Recurso no registrado | 5 | el código no existe en el catálogo (dos de ellos con unidad `ZZ`, que no es una unidad válida) |

Aclaraciones:

- **243 de 245:** las dos que faltan coinciden con las dos filas de unidad `ZZ` (explicación probable; el criterio exacto del conteo anterior no se conservó). Las 5 filas sin registro son esas dos y otras tres: ninguna tiene recurso en el catálogo, así que no son tarifas con otra fecha.
- **Diferencias de monto:** con esta clasificación exacta son 11 (6 + 3 + 2), no 12. El «12» del informe anterior venía de un criterio más laxo y no se pudo reproducir; esta cifra es la que reemplaza.
- Hay 22 tarifas registradas sin fila equivalente en el libro (todas borradores, versiones anteriores).

### Qué se podría renovar o aprobar (sin hacerlo)

- Hoy hay **1** tarifa aprobada y está en dólares sin tratamiento de IGV conocido: no sirve para cotizar en soles. Las demás (240) están en revisión.
- De las 240, unas 57 siguen vigentes a esta fecha y 183 están vencidas (vigencia del libro: 120 días, 180 en una).
- Se pueden proponer para aprobación las vigentes que coinciden con el libro; las vencidas necesitan **nueva consulta de mercado**, no solo aprobación.

### Información que falta para aprobar

1. Quién aprueba: la columna «Aprobado por» del libro está vacía en todas las filas; en One Facility la aprobación debe hacerla una segunda persona.
2. Constancia del precio (cotización o comprobante del proveedor) por tarifa.
3. Decisión sobre el FII excepcional: guardarlo como dato o fijarlo en el precio.
4. Corregir o descartar las cinco filas sin recurso (y la unidad `ZZ`).
5. Elegir cuál versión vale en los dos casos de versiones en conflicto.

## 2. Estado de la lectura de adjuntos

> Corrección del 2026-12-21: una primera versión de este documento decía que no existían el adaptador, el despachador ni el botón para pedir una lectura. **Sí existen** en el repositorio y están probados en CI con datos sintéticos; lo que no existe es un entorno donde correrlos.

| Parte | Estado | Evidencia |
|---|---|---|
| Código en `productization/mvp` | fusionado (PR #228) | lectores PDF/XLSX/DOCX/TXT, constancia de escaneo, ruta única, revisión humana, «Agregar al borrador» |
| Botón «Solicitar lectura» | existe, **apagado** | `RequestExtraction.tsx` (confirmación con aviso, un clic no encola dos veces); exige `VITE_ROMAX_EXTRACTION_REQUEST_ENABLED=true`, que no está definida en Vercel, y ser propietario |
| Función de cola | existe, **no aplicada** | `romax_extract_request_read` (migración `20261218200000`): permiso, interruptor por organización (apagado: no hay fila) y tipos elegibles |
| Escáner, despachador y lector aislado | existen como servicios, probados en CI | `scanner_service.py`, `worker_service.py`, `attachment_pipeline.py`; prueba `scripts/qa/romax_attachment_services_e2e.py` (duplicados, concurrencia, reintentos, recibos falsos, permisos) |
| Migraciones en Cloud | **no aplicadas**: seis (`20261218180000` a `20261218230000`) | `list_migrations` no las muestra; sí están las dos de conflicto 40001 y la de decisiones de precio |
| Servidor, antivirus operativo, credenciales | **no existen** | nada contratado |
| Reversión de las seis migraciones | **nueva en esta rama** | `supabase/rollback/2026121823*.sql`, probada aplicando y revirtiendo en CI (ver `ROMAX_ADJUNTOS_REVERSION.md`) |
| Alertas del despachador | **nuevas en esta rama** | aviso en el primer fallo, trabajo aparcado tras 6 fallos seguidos, aviso si la cola no responde |

**Ya funciona en producción:** correo → solicitud → análisis → cotización simulada → Excel (con precios ingresados por una persona).
**Solo pasó pruebas sintéticas:** todo lo que va de «adjunto» a «propuestas». Demuestra las reglas en una máquina desechable, no que un entorno alojado sea seguro.

### Restricción de diseño que condiciona el primer documento real

Los servicios **se niegan a arrancar contra el proyecto de producción** (`service_config.py`: lista de referencias de producción, solo aceptan un proyecto de pruebas y claves de ese proyecto). Es deliberado. Consecuencia: la lectura de un documento real no puede correr hoy sobre producción; necesita (a) un proyecto de pruebas aparte con una copia autorizada del documento, o (b) una decisión expresa, revisada por otra persona, de levantar esa barrera para un documento concreto. Es una decisión de ROMAX, no un detalle técnico.

## 3. Camino más corto

| # | Paso | Estado | Depende de ROMAX |
|---|---|---|---|
| 1 | Decidir proveedor, región, tope mensual y responsable | pendiente | sí |
| 2 | Reversión de las seis migraciones | **hecho** (esta rama) | no |
| 3 | Botón y función para pedir una lectura | ya existía; solo falta activarlos | no |
| 4 | Adaptador, despachador, reintentos, duplicados, concurrencia | ya existían; **alertas añadidas** | no |
| 5 | Elegir (a) o (b) de la sección 2 | pendiente | sí |
| 6 | Proyecto de pruebas con las migraciones y ensayo sintético en el servidor real: EICAR, firmas vencidas, reinicios, red limitada | pendiente | sí (paso 1) |
| 7 | Revisión de seguridad por una persona distinta de quien lo construyó | pendiente | sí |
| 8 | Aplicar las migraciones donde corresponda, crear credenciales y activar el botón solo para el propietario | autorización expresa | sí |
| 9 | Un documento real, con autorización del responsable y del cliente | autorización expresa | sí |

### Costo de referencia (verificado o no)

El lector exige un entorno de al menos 4 GB (ClamAV pide 3 GiB; documentación de ClamAV citada en `ROMAX_ADJUNTOS_ENTORNO_Y_PLAN.md`).

| Opción | Cifra | Estado de la verificación |
|---|---|---|
| Vercel Sandbox (plan Pro) | CPU activa 0,128 USD/h; memoria 0,0212 USD/GB-h (región iad1); 0,60 USD por millón de creaciones; crédito de 20 USD/mes; sesión máxima 24 h | **verificado el 2026-12-21** en la página oficial de precios. Con 4 GB y 500 documentos de 2 minutos serían unos 1,4 USD de memoria más la CPU activa: menor al crédito. Falta confirmar que los lectores en contenedor puedan correr dentro del sandbox |
| Servidor dedicado de 8 GB | ≈ 8,5–9 €/mes citado antes | **no verificado**: la página oficial de Hetzner no mostró precios y marcó los modelos como no disponibles al consultarla. No usar la cifra hasta confirmarla con el proveedor elegido |
| Cloud Run Jobs | dentro del nivel gratuito a ese volumen | **no verificado de nuevo** en esta revisión |

Ninguna se contrató. Para un solo documento el costo relevante es el tiempo de montar y probar el entorno, no el volumen.

### Reversión

Ver `ROMAX_ADJUNTOS_REVERSION.md`: apagar el botón, detener servicios y revocar credenciales, ejecutar los scripts en orden inverso y qué no se puede deshacer.

No hay copia de seguridad completa restaurable de producción.

## 4. Precios al crear una nueva versión del análisis

Las decisiones de precio cuelgan de cada partida de **un análisis concreto** (`analysis_item_id`, y `romax_save_quote_draft_v2` solo lee las del análisis actual). Si alguien guarda una versión nueva del análisis después de fijar precios, las partidas nuevas nacen sin precio y hay que decidirlas otra vez.

Para el recorrido de la primera cotización **no es necesario resolverlo**: el orden normal es análisis primero y precios después, y el borrador guarda los precios en cada versión de cotización. Se deja como siguiente paso: copiar la última decisión a la partida equivalente de la versión nueva solo cuando coincidan tipo, descripción normalizada, unidad y cantidad, y marcar el resto como «sin precio». Requiere una migración nueva (la séptima de esta cadena) y su reversión, por lo que no se hizo sin necesitarlo.

## 5. Decisiones que quedan pendientes para conectar el entorno real

1. Proveedor, región (ubicación de los datos de clientes), tope mensual y quién opera y recibe alertas.
2. Si el primer documento se lee en un proyecto de pruebas aparte o se levanta la barrera de producción para ese caso.
3. Destino de las alertas del despachador (hoy son líneas JSON con identificadores en el registro del servicio).
4. Plazo de conservación y borrado de copias del documento.
5. Descarga sin escanear: apagar o aceptar temporalmente.
6. Si algún contenido puede enviarse a un proveedor de IA (hoy: no).
7. Quién revisa la seguridad antes del primer documento.
8. Autorización expresa de ROMAX y del cliente para ese documento.

## 6. Bloqueos de correo → adjunto → análisis → cotización

1. Entorno y presupuesto sin decidir; no hay servidor ni credenciales.
2. La barrera de producción de los servicios obliga a decidir el punto 2 de la sección 5.
3. Seis migraciones sin aplicar (ahora con reversión probada).
4. Revisión de seguridad independiente pendiente.
5. Tarifas: ninguna aprobada y utilizable en soles; la mayoría vencidas.
6. Autorización expresa de ROMAX y del cliente.
