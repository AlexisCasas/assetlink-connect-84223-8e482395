# ROMAX: camino a la primera cotización asistida

Fecha: 2026-12-21. Candidato en borrador; sin merge, despliegue ni migraciones en Cloud. Este documento no contiene nombres de clientes, personas, correos ni importes de cotizaciones reales; las cifras de Cloud son conteos agregados leídos en solo lectura.

## Cómo trabaja ROMAX hoy

Según los formatos que ROMAX compartió (solo lectura, sin modificarlos):

| Etapa | Qué hace ROMAX | Dónde queda |
|---|---|---|
| Solicitud | Llega por correo con adjuntos (requerimientos, fotos, planos) | Correo; en el sistema, la oportunidad |
| Visita técnica | Un técnico llena el **Documento de alcance de visita técnica** | Excel por visita |
| Alcance | Descripción del servicio, cantidades y metrados, equipos y herramientas especiales | Mismo documento |
| Mano de obra | Por categoría (pintor, eléctrico, soldador, albañil, ayudante, prevencionista): personas, H-H y días | Mismo documento |
| Materiales | Descripción, cantidad, unidad, costo unitario y total | Mismo documento |
| Costos y precios | Matriz de costos con recargo (FII) por tramo de costo, IGV incluido en el costo y retirado una vez al vender | Libro de matriz de precios |
| Cotización | «Formato propio» por cliente: 1 resumen de costos por secciones (trabajos preliminares y movilización, suministro, mano de obra, pruebas y protocolos, entregables, gastos generales y utilidad), 2 seguridad, 3 aclaraciones técnicas, 4 total sin IGV, 5 condiciones de venta (precios sin IGV, validez, forma de pago, tiempo de entrega) | Excel/PDF numerado |
| Seguimiento | Estado de la cotización enviada, responsable y motivo si vence | Hoja de seguimiento; en el sistema, prioridad y responsables (migraciones aún no instaladas) |

## Estado verificado en Cloud (solo lectura, 2026-12-21)

| Dato | Valor | Nota |
|---|---|---|
| Tarifas de costo | **267** | 265 de la importación ECO-00A (referencias únicas, sin duplicados) + 2 manuales |
| Estado de las tarifas | 240 por revisar, 25 antecedentes (borrador), **1 aprobada**, 1 rechazada | La cifra «265» del informe anterior era correcta para la importación; el total es 267 |
| Vigencia | 205 de 267 vencidas; 57 tarifas por revisar siguen vigentes | Solo 58 de 772 recursos del catálogo tienen una tarifa vigente utilizable |
| Moneda e IGV | 266 en soles, 265 con IGV incluido, 2 con IGV desconocido | |
| Revisión | 265 sin revisor; 2 con revisor | Ninguna tarifa importada está aprobada |
| Catálogo | 772 recursos, 83 proveedores | |
| Historial de cotizaciones de ROMAX | 25 cotizaciones, 186 líneas, 25 documentos | Todas «sin verificar» con precio por revisar; 5 con cliente por revisar |
| Análisis técnicos | 16 partidas (10 servicio, 3 mano de obra, 3 equipo) | **Ninguna** con recurso del catálogo asociado |
| Versiones de cotización | 2, ambas borrador y simulación | |
| Migraciones | 142 | La última es `romax_server_conflict_without_retry` |

## Qué existe y dónde

Todo el recorrido de adjuntos es **una sola cadena de ramas** (cada PR contiene al anterior): #207 → #209 → #210 → #211 → #212 → #218 → #219 → #220 → #223 → #224 → #225. Los PR #217, #221 y #222 son ramas laterales (constancia de escaneo, que #218 integra; propuesta de entorno de pruebas; prueba conjunta). Ninguno está fusionado. Esta rama integra la cadena completa sobre `productization/mvp` (b5706b4).

| Pieza | Publicado en Cloud o producción | Solo en PR (borrador) |
|---|---|---|
| Solicitudes desde Gmail, relectura, revisión de sede | Sí (piloto detenido) | |
| Análisis técnico (`romax_save_opportunity_analysis_v2`) y borrador de cotización con precios ingresados (`romax_save_quote_draft`) | Sí | |
| Catálogo de tarifas con versiones, aprobación por otra persona y vigencia | Sí | |
| Importación de tarifas ECO-00A | **Datos importados** el 2026-12-14 (265) | El código de importación está en #192 |
| Historial de cotizaciones (HIST-01) | Sí | |
| Conflictos sin reintentos (40001) | Sí (#226 y #227) | |
| Escaneo con constancia, lectura aislada, propuestas, revisión humana, «Agregar al borrador» | No | #207–#225 |
| Prioridad y responsables comerciales | Código fusionado; **migraciones no instaladas** | |
| Asociación de precios del catálogo a las partidas | No | Módulo nuevo de este candidato (ver abajo) |
| Exportación a los formatos de ROMAX | Componente PDF existente | Falta ajustarlo a las secciones del formato propio |

## Recorrido objetivo y su estado

| Paso | Estado | Probado de punta a punta |
|---|---|---|
| Solicitud | Publicado (creación automática detenida) | Sí, en la etapa de Gmail anterior; no se repitió ahora |
| Seleccionar adjunto | PR #220, apagado | Pruebas del PR; no se ha usado con un adjunto real |
| Escanear | PR #217/#218/#219/#223: ClamAV real en CI | Con archivos sintéticos en CI; falta servidor, firmas y emisor en producción |
| Leer | PR #207/#209–#211: lectores sin red | Con archivos sintéticos en CI |
| Revisar alcance y recursos | PR #211/#212/#220 | Pruebas de la pantalla; sin documento real |
| Pasar al análisis | PR #212 («Agregar al borrador») | Pruebas unitarias |
| Asociar precios | **Módulo nuevo** `romaxQuoteDraft.ts` | 9 pruebas unitarias; **no conectado** a la pantalla ni a la base |
| Borrador de cotización | Publicado con precios ingresados | Sí; sin origen del precio por línea |
| Revisión y seguimiento | Parcial | Prioridad/responsables sin instalar |

## Lo agregado en este candidato

`src/components/provider/romaxQuoteDraft.ts` y `tests/romax-document-quote-draft.test.ts`. Funciones puras, sin acceso a datos:

- Una tarifa del catálogo es solo una **sugerencia** hasta que una persona la acepta o escribe su propio precio.
- Origen por línea: `manual`, `catalogo_aprobado`, `catalogo_por_revisar`, `catalogo_vencido`, `catalogo_borrador` (nunca da precio) o `sin_precio`.
- Se señalan: tarifa sin aprobar, vencida, antecedente, unidad distinta, otra moneda, IGV desconocido, falta de cantidad o de tarifa. No hay precio por defecto.
- Precio de venta desde el costo con las fórmulas verificadas en ECO-00A (recargo por tramo según el costo redondeado; IGV retirado una vez). Mismos vectores que las pruebas de ECO-00A.
- Los totales cuentan solo las líneas con precio decidido; el borrador indica cuántas faltan y cuántas se aceptaron con advertencia.
- Secciones propuestas según el formato de ROMAX: servicios, suministro, mano de obra. **Supuesto a confirmar con ROMAX:** a qué sección va cada tipo de partida y cómo entran movilización, pruebas, entregables, gastos generales y utilidad, que hoy se ingresan a mano.

## Qué falta

1. Aplicar en orden las seis migraciones de adjuntos y las dos de prioridad y responsables (cada una con autorización). Las de prioridad y responsables deben corregirse antes por el error 40001 (ver `ROMAX_CONFLICTO_40001.md`).
2. Asociar cada partida del análisis a un recurso del catálogo (hoy ninguna lo está): sugerencia por coincidencia, siempre confirmada por una persona.
3. Conectar el módulo a la pantalla de cotización y guardar el origen del precio en cada línea de la versión (cambio de base y de pantalla).
4. Aprobar tarifas: lo hace otra persona distinta de quien las registró. Hoy hay una aprobada; 57 vigentes por revisar; el resto vencidas.
5. Exportar a Excel/PDF según el formato propio de ROMAX.
6. Para un documento real: servidor de escaneo con firmas al día, entorno aislado para los lectores y presupuesto (ver `ROMAX_ADJUNTOS_ENTORNO_Y_PLAN.md`).

## Recorrido conectado a la pantalla (demostración sintética)

Migración `20261221150000_romax_item_price_decisions.sql` (**no aplicada en Cloud**; solo probada en bases desechables):

| Pieza | Qué hace |
|---|---|
| `romax_item_price_decisions` | Registro que solo crece: cada decisión de precio de una partida (tarifa o manual), con quién, cuándo, el motivo y una copia de cómo se veía la tarifa (estado, vigencia, unidad, costo, revisor). Nadie puede editarla ni borrarla. |
| `romax_price_candidates` | Tarifas que el catálogo ofrece para cada partida (por recurso vinculado o por búsqueda). Solo para quien tiene acceso de lectura de costos; sin acceso devuelve vacío y la pantalla pide precio manual. |
| `romax_decide_item_price` | Registra la decisión. El servidor **recalcula** el precio de venta desde la tarifa (no confía en el importe de la pantalla). Rechaza tarifas en borrador, rechazadas o archivadas, de otra organización, en otra unidad, en dólares o sin IGV definido. Una tarifa sin aprobar o vencida exige un motivo; un precio manual también. |
| `romax_link_item_resource` | Guarda la elección de recurso para la próxima cotización; no toca precios. |
| `romax_save_quote_draft_v2` | Arma el borrador **solo desde las decisiones**; cada línea guarda origen del precio, decisión, tarifa y motivo. Con tarifas sin aprobar o vencidas solo permite simulación. Un conflicto de versión responde una sola vez (409), sin reintentos. |

La función publicada `romax_save_quote_draft` no se modificó. La pantalla (`RomaxOpportunityQuotation.tsx`) usa el módulo `romaxQuoteDraft.ts` para mostrar la etiqueta de cada tarifa (aprobada / por revisar / vencida / antecedente / sin tarifa), pero el importe que cuenta es el que calcula el servidor.

Pruebas: `supabase/tests/romax_item_price_decisions.test.sql` (permisos, separación entre organizaciones, persistencia, cambio de precio, recorrido normal y sin tarifa, no modificar decisiones) y `tests/romax-document-quote-screen.test.ts` (modelo de la pantalla). Datos 100 % sintéticos.

Pendiente para exportar al formato de ROMAX: ver la sección «Qué falta».

## Exportación a Excel en el formato de ROMAX (demostración sintética)

Desde el historial de cotizaciones, cada versión tiene el botón **Exportar Excel**. Abre un panel de revisión y genera el archivo en el navegador; no hay envío al cliente.

- **Estructura** (tomada del formato propio de ROMAX, leído sin modificarlo): encabezado con cliente, sede, servicio y referencia; 1. Resumen de costos con seis secciones y subtotal por sección; 2. Consideraciones de seguridad; 3. Aclaraciones técnicas; 4. Total sin IGV (IGV y total referenciales); 5. Condiciones de venta.
- **Sección de cada partida**: es una propuesta (materiales y equipos → Suministro, mano de obra → Mano de obra, resto → Servicios) que una persona puede cambiar por partida. ROMAX no ha confirmado la regla; el archivo no la presenta como definitiva.
- **Conceptos que no vienen del análisis** (movilización, pruebas y protocolos, entregables, gastos generales, utilidad): salen como PENDIENTE y no suman al total. Solo suman si una persona escribe un monto sin IGV.
- **Totales**: con los conceptos pendientes, subtotal, IGV y total son exactamente los del borrador guardado. Si las partidas no suman su propio subtotal, el export se rechaza. Los subtotales y totales del Excel son fórmulas con su resultado calculado.
- **Datos internos**: solo salen descripción, unidad, cantidad, precio unitario y total de cada partida. No salen costos, tarifas, origen del precio, motivos ni quién decidió (verificado con valores centinela en las pruebas, también en el XML del archivo).
- **Permisos**: el export solo lee versiones de cotización, que ya solo ven propietario, administrador, gerente y gestor de cotizaciones de la misma organización (pruebas pgTAP). Un visualizador u otra organización no ven versiones.
- **Pendiente de ROMAX**: confirmar secciones por tipo de partida, textos de seguridad/aclaraciones/condiciones y si el formato cambia por cliente.

### Demostración de punta a punta (CI, base desechable)

El flujo `romax-first-quote-demo` ejecuta con las funciones y roles reales: tarifas registradas por logística → una aprobada por una segunda persona → precios confirmados por una persona (tarifa aprobada, tarifa pendiente con motivo, precio manual con motivo) → borrador guardado por el servidor → Excel desde ese borrador → verificación de totales y de que no hay datos internos. Sube el Excel como artefacto.

| Paso | Estado |
| --- | --- |
| Solicitud y adjunto leído | **Simulado**: el adjunto es solo una referencia en el ítem; no se escanea ni se lee ningún archivo. La cadena real de escaneo y lectura se prueba en su propio trabajo de CI. |
| Ítems del análisis revisados | Insertados como datos de prueba; la pantalla que los pasa al análisis se prueba aparte. |
| Tarifas, aprobación, decisiones y borrador | Real (funciones y permisos reales en base desechable). |
| Excel | Real (mismo código que el botón). |
| Cloud, despliegue, correo, adjuntos reales | No ejecutado. La migración nueva no está aplicada en Cloud. |

