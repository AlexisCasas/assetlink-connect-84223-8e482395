# ROMAX HIST-01A/B/C/D — Ventas confirmadas y revisión de partidas globales
**Corte:** 05/12/2026 | **Base:** `productization/mvp` | **Referencia:** `RMX-2026-0209` (PDF validado visualmente con usuario) | **Alcance:** histórico de 25 ventas ROMAX, sin cambiar el archivo original.

## Contrato y decisiones
- **HIST-01A:** el usuario confirma comercialmente **25 ventas** de ROMAX; se inserta una atestación por histórico (organización ROMAX, lote importado 25). El campo anterior `commercial_status=unverified` y `price_review=pending` **no se sobrescribe**, porque la validación documental y el costo real de ejecución no se deducen de la confirmación de ventas. La UI prioriza la atestación de negocio y muestra «Venta confirmada · ROMAX».
- **HIST-01B:** identificar precio global de una **partida madre** cuando la procedencia `source_note` etiqueta inequívocamente `PDF 1. PROPUESTA ECONÓMICA; Grupo N`; las subpartidas siguientes se **sugieren** como incluidas, y las alternativas excluyentes como alternativas. Se conservan los PDFs, las descripciones, los importes extraídos y su procedencia. **No asignar precios faltantes por inferencia.** En documentos sin marcadores fiables, pendiente de revisión manual.
- **HIST-01C:** filtrar «partidas por revisar» por cotización; una subactividad incluida no se marca automáticamente como precio unitario faltante. Es una **propuesta**, no validación hasta que el revisor confirme y documente.
- **HIST-01D:** revisor con rol autorizado puede clasificar, justificar y corregir cantidad, unidad, precio unitario o importe (solo en partidas valorizadas), creando un **evento inmutable** en `commercial_quote_line_reviews`. Se conserva el valor extraído original. La edición se muestra como detalle de revisión, no altera cifras originales de fuentes ni el importe global de la cabecera sin conciliación.

## Caso de regresión RMX-2026-0209
PDF: tres partidas globales valorizadas — Diagnóstico S/ 15,000, Trabajos de gabinete S/ 12,500, Expediente final S/ 15,000; subtotal S/ 42,500 e IGV 18% S/ 7,650, total S/ 50,150. Las once subpartidas textuales están incluidas o son opciones de su madre. No se suman a las tres madres. La fuente puede contener valores técnicos ocultos o invisibles; **no** presentarlos como cotizados independientemente, salvo revisión humana.
- Se verificó previamente Cloud: 14 líneas del histórico, 3 con marcadores de grupo, 11 detalle sin precio y sin duplicación. La factura real, costo de ejecución y margen no están demostrados por el PDF.
- Caso adicional requerido: `RMX-2026-0197` (5 actividades con importe ausente, sin marcador de madre fiable): debe quedar **por revisar**, no autoasignar precio global.

## Seguridad
- `commercial_quote_sale_confirmations`: tabla separada con PK por organización/histórico; lectura RLS, sin CRUD directo a authenticated. El lote atestado se inserta mediante el paso de datos separado (ver HIST-01-FIX), con `ON CONFLICT DO NOTHING` y previo conteo exacto 25.
- `commercial_quote_line_reviews`: append-only con referencias compuestas por tenant/histórico/línea, RLS SELECT, INSERT solo membresía activa y rol owner/admin/manager/quote_manager, `reviewed_by=auth.uid()`. No hay UPDATE/DELETE. Cambiar una revisión requiere otro evento.
- Importes de `included_detail`, `descriptive` o `alternative` no admiten sobrescribir unit_price ni line_total.
- Usuario no puede convertir confirmación comercial en confirmación financiera, costo vigente ni resultado de ejecución.
- Mantener autorización Google Drive independiente para abrir documentos. No activar lectura de adjuntos inseguros ni extracción general.

## QA y flujo manual
1. Oportunidades → **Histórico de cotizaciones**; las 25 ventas ROMAX deben mostrar «Venta confirmada · ROMAX».
2. Buscar `RMX-2026-0209`, abrir detalle. Confirmar 3 madres por S/ 15,000; S/ 12,500; S/ 15,000 y sus 11 detalles explicativos; suma solo de madres = S/ 42,500.
3. Debajo de la tabla, «Revisión de partidas históricas», alternar pendientes/todas. Elegir línea, clasificar y registrar revisión justificada. Comparar original frente a corrección, reabrir y verificar que persiste; intentar usuario sin rol y org cruzada (denegado).
4. Buscar `RMX-2026-0197`, no marcar 5 conceptos sin importe como incluidos sin fuente; permitir revisión explícita.
5. Confirmar que importes de cabecera y `price_review` no cambian al clasificar y que el historial de eventos no permite UPDATE/DELETE.

## Gates
- CI: contrato de roles/RLS, tests de clasificación, eslint y build; regresiones transversales.
- Migración Cloud: **solo tras CI**. Verificar 25 atestaciones, cero modificaciones a `commercial_quote_history` y 0 revisiones automáticas `confirmed`.
- Preview QA: navegación, cálculo global y persistencia.
- Merge/producción: después de gates y con rollback frontend. La confirmación de venta **no habilita** precios como tarifas vigentes.


## Ajuste UX — doble estado por partida (solicitado 05/12/2026)
El tipo estructural de una partida **no es** su revisión documental. En `Histórico → Ver detalle → Revisión de partidas históricas`, visualizar dos indicadores independientes:
1. **Tipo de partida:** `Precio individual`, `Precio global`, `Incluida en precio global`, `Alternativa no acumulable`, `Solo descripción del alcance` o `Tipo por determinar`. Cuando no existe revisión humana, la pantalla lo identifica como sugerencia automática, no como dato confirmado.
2. **Estado de revisión:** `Pendiente de validar` cuando hay tipo sugerido sin confirmación, `Requiere aclaración` si la información es insuficiente o una revisión humana así lo indica, y `Confirmada por el usuario` solo si se guardó un evento append-only `review_state=confirmed`.

**Regla crítica:** una partida que la IA/heurística clasifica como `individually_priced` por tener cantidad, precio e importe **sigue pendiente de validar** hasta que un humano contraste el PDF y guarde la revisión. Las estadísticas de «pendientes» incluyen todas las partidas sin confirmación, no solo las ambiguas. Ejemplo `RMX-2026-0197`: las primeras tres partidas aparecen como `Precio individual + Pendiente de validar`; las otras cinco como `Tipo por determinar + Requiere aclaración`. En `RMX-2026-0209`, los padres globales y detalles incluidos también quedan pendientes de confirmación humana, aunque la sugerencia estructural sea fuerte.

Este cambio **no introduce migraciones, no cambia importes, no actualiza automáticamente `review_state`, no altera las 25 ventas confirmadas**, ni fusiona la versión de trabajo. Se registra en PR #160 y se valida mediante CI específico, tests de presentación y QA en Preview.

## HIST-01-FIX — instalación limpia (11/12/2026)
**Fallo:** la migración `20261205231437` exigía 25 filas reales de ROMAX y abortaba cualquier base nueva, incluida la de CI.

**Corrección:** la migración queda solo con estructura (tablas, índices, RLS, permisos). La atestación de las 25 ventas pasa, sin cambiar su lógica, a `supabase/data/romax_hist01_sale_attestation.sql`.

| Entorno | Efecto |
|---|---|
| Cloud (versión ya aplicada) | Ninguno: Supabase no vuelve a ejecutar una versión registrada. Las 25 atestaciones permanecen. |
| Instalación limpia | Crea la estructura sin datos. No se ejecuta el paso de datos. |
| Base con las 25 filas pero sin la versión aplicada (p. ej. restauración) | Aplicar la migración y luego, manualmente, el paso de datos. |

El paso de datos es repetible, no modifica el histórico y se niega a escribir si el lote no tiene exactamente 25 filas. Prueba: `supabase/qa/hist01/attestation.sh` (solo base desechable, filas sintéticas).
