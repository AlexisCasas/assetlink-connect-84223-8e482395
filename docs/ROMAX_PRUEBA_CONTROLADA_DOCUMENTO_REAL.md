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

| Parte | Estado | Evidencia |
|---|---|---|
| Código en `productization/mvp` | fusionado (PR #228) | lectores PDF/XLSX/DOCX/TXT, constancia de escaneo, ruta única, revisión humana, «Agregar al borrador» |
| Migraciones en Cloud | **no aplicadas**: seis (`20261218180000` a `20261218230000`) | `list_migrations`: ninguna de esas versiones figura; sí están las dos de conflicto 40001 y la de decisiones de precio |
| Pantallas de lectura | apagadas en producción | las variables `VITE_ROMAX_EXTRACTION_*` no existen en Vercel |
| Antivirus | solo código y prueba en CI con ClamAV real | no hay servidor, ni firmas actualizadas, ni emisor con credencial |
| Servidor/entorno aislado | no existe | nada contratado |
| Credenciales | no existen (`romax_scanner`, `romax_work_api`, `romax_reader`) | ver `ROMAX_ADJUNTOS_PROCESOS.md` |
| Adaptadores y despachador | no existen fuera de pruebas | `attachment_pipeline.py` solo se llama desde pruebas |
| Elegir un documento desde la pantalla | no existe | no hay botón que ponga un adjunto en cola |
| Reversión de las seis migraciones | **no existe script** | solo hay reversiones para las migraciones 40001 y de decisiones de precio |

**Ya funciona en producción:** correo → solicitud → análisis → cotización simulada → Excel (con precios ingresados por una persona).
**Solo pasó pruebas sintéticas:** todo lo que va de «adjunto» a «propuestas» (CI con base, Storage, ClamAV y contenedores desechables; EICAR y firmas vencidas incluidos). Eso demuestra las reglas, no que un entorno alojado sea seguro.

## 3. Camino más corto

| # | Paso | Quién | Depende de ROMAX |
|---|---|---|---|
| 1 | Decidir proveedor, región, tope mensual y responsable | ROMAX / propietario | sí |
| 2 | Scripts de reversión de las seis migraciones, probados en CI | desarrollo | no |
| 3 | Función autenticada que pone **un** adjunto en cola (el navegador nunca usa la clave de servicio) y botón «Leer este documento» para el propietario | desarrollo | no |
| 4 | Adaptador real: cola ↔ Storage ↔ escáner ↔ lector, y despachador de un trabajo a la vez, con alertas | desarrollo | no (probado con sintéticos) |
| 5 | Proyecto de pruebas aparte con las migraciones candidatas, y ensayo completo sintético en el servidor: EICAR, firmas vencidas, reinicios | desarrollo + proveedor | sí (paso 1) |
| 6 | Revisión de seguridad por una persona distinta de quien lo construyó | ROMAX | sí |
| 7 | Aplicar las seis migraciones en producción, crear credenciales, activar la pantalla solo para el propietario | autorización expresa | sí |
| 8 | Un documento real, con autorización del responsable y del cliente | autorización expresa | sí |

### Costo de referencia

El lector exige un entorno de al menos 4 GB (ClamAV pide 3 GiB). Cifras de lista de `ROMAX_ADJUNTOS_ENTORNO_Y_PLAN.md`, a confirmar antes de contratar:

| Opción | Costo aproximado | Nota |
|---|---|---|
| Servidor dedicado de 8 GB | ≈ 9 €/mes fijos | reutiliza los contenedores que ya pasan CI; ROMAX asume parches y alertas |
| Vercel Sandbox por documento | ≈ 3,5 USD/mes a 500 documentos, dentro del crédito del plan Pro | menos operación; hay que adaptar los contenedores |
| Cloud Run Jobs | dentro del nivel gratuito a ese volumen | hay que separar el lector |

Ninguna se ha contratado. Un solo documento de prueba no necesita volumen: el costo real es el servidor encendido o el tiempo de montarlo.

### Pruebas previas (todas con archivos sintéticos)

CI de adjuntos (ya existe); ensayo en el proyecto de pruebas con EICAR bloqueado, firmas viejas que detienen el trabajo, archivo cambiado tras escanear, reinicios y caídas del servidor; funciones con `40001` llamadas por la API (ya corregidas y publicadas); salida de red del servidor limitada y comprobada desde dentro.

### Reversión

1. Apagar la pantalla (quitar las variables `VITE_ROMAX_EXTRACTION_*`) y volver al despliegue anterior en Vercel.
2. Detener el despachador y revocar las credenciales del emisor y del worker.
3. Ejecutar los scripts de reversión de las migraciones (paso 2: hoy **no existen**).
4. Lo que no se deshace: propuestas ya publicadas y constancias emitidas (la base impide editarlas); copias del documento en Storage se borran con el plazo de retención, que aún no está definido.

No hay copia de seguridad completa restaurable de producción: cualquier migración nueva depende de que la reversión sea correcta.

## 4. Qué se puede avanzar sin esperar a ROMAX

- Pasos 2, 3 y 4 de la sección 3 (reversión, botón y función de cola, adaptador y despachador con alertas), siempre contra archivos sintéticos.
- Estado y origen de precio por partida al versionar (ya cubierto por las decisiones de precio; falta conservar el precio al crear una versión nueva del análisis).
- Herramienta de conciliación (esta entrega) y su uso periódico cuando ROMAX actualice el libro.

## 5. Bloqueos reales de correo → adjunto → análisis → cotización

1. Entorno y presupuesto sin decidir (proveedor, región, tope, responsable).
2. Credenciales de emisor y worker inexistentes.
3. Sin adaptador, despachador ni botón para elegir un documento.
4. Seis migraciones sin aplicar y sin script de reversión.
5. Revisión de seguridad independiente pendiente.
6. Tarifas: ninguna aprobada y utilizable en soles; la mayoría vencidas.
7. Autorización expresa de ROMAX y del cliente para un documento concreto.
