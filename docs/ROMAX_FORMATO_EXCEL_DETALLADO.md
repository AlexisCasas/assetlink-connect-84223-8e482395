# ROMAX — Excel de cotización en formato detallado (dos archivos)

Todas las cifras de este documento y de las pruebas son **sintéticas**. El archivo de referencia (`Formato_detallado_cotizacion_ROMAX.xlsx`) tiene datos y porcentajes ficticios: solo se usó para entender la estructura; no son tarifas aprobadas. No se modificó ningún archivo original de ROMAX.

## 1. Comparación

| Aspecto | PDF originales de ROMAX (Drive, solo lectura) | Referencia detallada | Exportación anterior (Formato propio) | Ahora |
|---|---|---|---|---|
| Secciones | 1 Descripción (servicios y «materiales y equipos de apoyo»), 2 Seguridad, 3 Aclaraciones, 4 Totales, 5 Condiciones | igual, 5 secciones | 6 secciones propias | las 5 secciones de ROMAX |
| Totales | 4.1 Mano de obra, 4.2 Materiales y consumibles, 4.3 Movilización, 4.4 G.G. + utilidad (una fila), total **sin IGV** | MO, equipos y herramientas, materiales, movilización, G.G. y utilidad, total, IGV 18 %, total con IGV | por sección | filas por categoría (+ G.G. y utilidad según elección), total sin IGV, IGV, total con IGV |
| Equipos | dentro de «materiales y equipos de apoyo» | fila propia «equipos y herramientas» | sin categoría | fila propia (ver decisión 1) |
| Costos internos | no aparecen | hoja «Cálculo interno» **en el mismo libro** | no | **archivo aparte** |
| Fórmulas / metadatos | PDF | fórmulas en el libro que se envía | fórmulas | cliente: **ninguna** fórmula, sin hojas ocultas, sin comentarios ni nombres definidos |
| Faltantes | — | texto pendiente | PENDIENTE | PENDIENTE, sin importe, fuera del total |

## 2. Qué se generó

- **Archivo del cliente** `Cotizacion_CLIENTE_<referencia>_V<n>.xlsx`: una hoja visible, solo valores: título, aviso de simulación/borrador, cliente, sede, referencia, servicio, versión; 1 descripción (actividad, descripción, unidad, cantidad; sin precios unitarios); 2 seguridad; 3 aclaraciones; 4 total por categoría, total sin IGV, IGV, total con IGV; 5 condiciones de venta.
- **Detalle interno** `Detalle_INTERNO_NO_ENVIAR_<referencia>_V<n>.xlsx`: por categoría (mano de obra, equipos y maquinaria, herramientas, materiales y consumibles, movilización, servicios y otros, gastos generales y utilidad): cantidad, precio unitario sin IGV, importe, costo de la tarifa (con IGV, tal como está guardado) y su equivalente sin IGV, margen, origen del precio y «por revisar». Subtotales con fórmulas y resultado. Cada hoja dice «NO ENVIAR AL CLIENTE».
- Ambos salen del **mismo borrador validado** (`buildModel`): cantidades, precios, subtotal, IGV, total y versión son los del borrador; si las líneas no suman, no se genera nada.
- Lo que no tiene dato sale **PENDIENTE** (costo de una partida con precio manual, movilización, pruebas, entregables, G.G., utilidad, tiempo de entrega). No se inventa ningún importe.
- Los importes escritos por una persona para movilización, pruebas, entregables, G.G. y utilidad se muestran como categoría; G.G. y utilidad pueden ir en **una fila** (como los PDF de ROMAX) o **repartidos** entre las categorías con redondeo al centavo, para que el cliente no vea el margen.

## 3. Pruebas (CI, datos sintéticos)

`tests/romax-document-quote-detailed.test.ts` (9) y `tests/ui/romax-quote-export-panel.test.tsx` (5): categorías propuestas y modificables; totales = borrador; costo y margen solo donde existe costo; reparto al centavo; borrador incoherente rechazado; cliente: una hoja visible, sin `<f>`, sin comentarios/nombres/ocultos/partes extra, sin ningún texto de costo, margen, origen ni motivo y sin precios unitarios ni importes de G.G./utilidad cuando están repartidos; interno: mismas cifras y versión que el cliente, sin motivos ni personas; nombres de archivo distintos. Las pruebas anteriores de no filtración se mantienen.

## 4. Decisiones de formato por confirmar con ROMAX

1. ¿«Equipos y herramientas» como fila propia (referencia) o dentro de materiales como en los PDF?
2. G.G. y utilidad: ¿una fila visible (PDF) o repartidos en las categorías (no se ve el margen)? El panel permite elegir; falta el valor por defecto.
3. ¿Mostrar precio unitario y parcial por actividad al cliente (los PDF sí muestran parciales)? Hoy no.
4. Categoría de cada partida: la regla actual (tipo del análisis → categoría) es solo una propuesta.
5. Si el IGV se muestra (referencia sí; PDF no).
6. Porcentajes de G.G. y utilidad: hoy se escribe el importe; si ROMAX aprueba porcentajes por tramo, se calcularían (FII estándar 30/20/15 % no está aprobado para este fin).
7. Tiempo de entrega y textos de seguridad/aclaraciones/condiciones por defecto (hoy los de la plantilla; entrega PENDIENTE).
8. Metadatos del archivo del cliente: hoy autor «ROMAX» y fecha de generación; confirmar o dejarlos vacíos.
9. El costo de la tarifa incluye IGV; se convierte a sin IGV dividiendo entre 1,18. Confirmar.
