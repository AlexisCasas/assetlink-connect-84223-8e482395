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
- **Decisiones aprobadas por ROMAX (2026-12-21):** (1) «Equipos y herramientas» es una fila propia del resumen comercial, **solo cuando el servicio tiene partidas de equipos o herramientas**; un servicio sin ellas no muestra la fila ni agrega costo alguno. (2) «Gastos generales y utilidad» va **juntos en una sola fila visible** en el Excel del cliente (sin desglose, sin porcentajes).
- **Sin duplicar:** si los precios de las partidas ya incluyen gastos generales y utilidad, el panel tiene la casilla «Los precios de las partidas ya incluyen gastos generales y utilidad»: la fila dice «Incluidos en las partidas», no suma nada y escribir un importe de gastos generales o utilidad se rechaza. El reparto automático entre categorías se eliminó.
- **Permisos:** el detalle interno solo se ofrece a quien tiene permiso de costos (`romax_can_read_rates` de la organización; si la consulta falla o aún no responde, no se ofrece). El archivo del cliente no depende de ese permiso porque no contiene datos internos. Todo se calcula en el navegador con los datos de la organización ya cargada (las reglas de acceso de la base no cambian).

## 3. Pruebas (CI, datos sintéticos)

`tests/romax-document-quote-detailed.test.ts` (11) y `tests/ui/romax-quote-export-panel.test.tsx` (7): categorías propuestas y modificables; totales = borrador; costo y margen solo donde existe costo; reparto al centavo; borrador incoherente rechazado; cliente: una hoja visible, sin `<f>`, sin comentarios/nombres/ocultos/partes extra, sin ningún texto de costo, margen, origen ni motivo y sin precios unitarios, sin gastos generales ni utilidad por separado y sin porcentajes (salvo IGV 18 %); con y sin equipos; gastos generales ya incluidos no se suman dos veces; el detalle interno solo con permiso de costos; interno: mismas cifras y versión que el cliente, sin motivos ni personas; nombres de archivo distintos. Las pruebas anteriores de no filtración se mantienen.

## 4. Decisiones de formato

Aprobadas: equipos y herramientas en fila propia cuando corresponda; gastos generales y utilidad en una sola fila visible.

Siguen pendientes de confirmar con ROMAX:
1. ¿Mostrar precio unitario y parcial por actividad al cliente (los PDF sí muestran parciales)? Hoy no.
2. Categoría de cada partida: la regla actual (tipo del análisis → categoría) es solo una propuesta; la persona puede cambiarla.
3. ¿Se muestra el IGV al cliente (la referencia sí, los PDF no)? Hoy sí.
4. Porcentajes de gastos generales y utilidad: hoy se escribe el importe; si ROMAX aprueba porcentajes por tramo, se calcularían (el FII estándar 30/20/15 % no está aprobado para este fin).
5. Tiempo de entrega y textos por defecto de seguridad, aclaraciones y condiciones (entrega queda PENDIENTE).
6. Metadatos del archivo del cliente: hoy autor «ROMAX» y fecha de generación; confirmar o dejarlos vacíos.
7. El costo de la tarifa incluye IGV; se convierte a sin IGV dividiendo entre 1,18. Confirmar.
8. Cuando el cliente ve una sola fila de gastos generales y utilidad, puede deducir su proporción respecto al total; es consecuencia de la decisión 2 y se acepta expresamente.

## 7. Trazabilidad: el Excel es exactamente una versión guardada

**Problema detectado en la prueba QA.** La versión guardada V1 sumaba S/ 620.89, pero el panel permitía escribir gastos generales y utilidad solo en pantalla; el Excel salía con S/ 738.89 y no existía ninguna versión guardada con ese total.

**Regla nueva (sin migraciones, reutilizando el versionado existente):**

1. El Excel solo contiene lo que tiene la versión guardada: mismas partidas, mismas cantidades, mismos precios, mismo subtotal, IGV y total. El panel ya no tiene casillas de importe; un importe escrito fuera de la versión se rechaza (nunca se suma).
2. Gastos generales, utilidad, movilización u otros importes se agregan como **partidas del análisis técnico**, se les confirma precio y se guarda una **nueva versión**. Luego se exporta esa versión.
3. Una partida cuya descripción dice «gastos generales» o «utilidad» se propone en la categoría «Gastos generales y utilidad» y sale en el Excel del cliente como la fila única de ese nombre (no como actividad). Una partida de movilización cubre «Movilización y desmovilización».
4. «No aplica / ya está en las partidas» quita la etiqueta PENDIENTE de pruebas o entregables, pero nunca agrega importe. La casilla «los precios ya incluyen gastos generales y utilidad» no se puede combinar con una partida de gastos generales/utilidad (evita duplicarlos).
5. Relación archivo ↔ versión: el nombre lleva la versión (`_V2`), el archivo del cliente guarda en sus propiedades «Versión guardada V2 · <8 primeros caracteres del id> · total con IGV», y el detalle interno lo muestra en una fila visible.
6. La pantalla avisa, antes de los botones de descarga y junto a «Guardar nueva versión»: (a) cambios sin guardar (total en pantalla frente al total guardado); (b) que se exporta una versión que no es la más reciente.

Pruebas: `tests/romax-document-quote-detailed.test.ts`, `tests/romax-document-quote-draft.test.ts` (avisos), `tests/ui/romax-quote-export-panel.test.tsx`. No cambia tarifas, base de datos, adjuntos, Gmail, cron ni piloto.
