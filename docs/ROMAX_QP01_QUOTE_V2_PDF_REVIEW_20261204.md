# ROMAX QP-01 — Versión 2 de cotización, PDF y aprobación

## Alcance
Caso piloto: `SC-0000157486-2026`, oportunidad `8491ae33-d8c3-4e74-9615-49361640e1fb`.
El análisis técnico original `a584cc2d-6212-445d-8195-394226ed38cc`, **V1**, tiene 7 partidas y se conserva íntegro.

**Separación de versiones**:
- `romax_opportunity_analyses`: versiones técnicas, sin importes. V1 sin sobrescribir.
- `romax_opportunity_quote_versions`: cotizaciones económicas, cada una con snapshot JSON de líneas, importe unitario y totales. Nunca confundir una cotización V2 con un análisis técnico V2.
- Historial comercial `commercial_quote_history` y la tabla heredada `quotes` quedan intactos.

## Registros Cloud comprobados
- Cotización **V1**: snapshot de 7 partidas, sin precios, borrador de referencia.
- Cotización **V2**: 7 servicios x S/ 850.00, subtotal S/ 5,950.00, IGV 18% S/ 1,071.00, total S/ 7,021.00; `is_simulation=true`, `quote_status=draft`.
- Ambos snapshots vinculados al análisis V1; no se aplicaron precios de catálogo, no se emitió ni envió oferta al cliente.
- El registro se verificó en `hplchnsseylngjopgbtl`; migración `romax_quote_versions_pdf_review` aplicada.

## Flujo funcional
1. Oportunidades → UTP Lima Norte → Análisis técnico → Cotización económica ROMAX.
2. Revisar y editar precios; el backend determina cantidades, descripción, subtotal/IGV/total, usando exclusivamente los items del último análisis técnico guardado. Guardar crea una versión nueva con concurrencia y comparación por versión esperada. No crea una nueva versión si el snapshot es idéntico.
3. Generar PDF desde cualquier snapshot guardado: 2 páginas, estilo de plantilla `BORRADOR-ROMAX(1).pdf`, secciones Alcance y partidas, Aclaraciones, Seguridad, Soporte, Resumen Económico, Condiciones. Las simulaciones llevan marcas no aprobables.
4. Para una oferta **real**, el usuario debe revisar importes y desmarcar `Precios simulados`, guardar versión independiente y someterla a revisión comercial. Los roles owner/admin/manager gestionan revisión; quote_manager puede preparar pero no aprobar. Una simulación nunca puede ser aprobada, incluso por SQL.
5. El flujo de revisión admite `draft → in_review → approved/rejected`. No envía correos ni publica PDF automáticamente.

## Seguridad
- Tabla con RLS tenant y SELECT únicamente para miembros activos autorizados. Sin escrituras CRUD directas desde el cliente.
- RPCs de guardado/revisión con `auth.uid`, validación de roles/organización, versionado optimistic + advisory lock, comprobación de IDs de ítems y montos (0..999999.99), IGV calculado por servidor.
- No modifica Gmail, Storage, escaneo antivirus ni el trabajador documental. No mueve archivos sin escaneo ni modifica el catálogo.
- Frontend descarga PDF generado de la versión persistida sin alojarlo en Storage; persistencia de documento binario e historial de aprobadores diferentes es un incremento posterior.

## Gates / aceptación
- Migración e inserción inicial: PASS (lectura SQL).
- CI de tipado/lint/build, PDF y controles de aprobación: pendiente hasta completar GitHub Actions.
- QA de UI en Preview autenticado: cargar cotización V2, PDF de 2 páginas, no poder enviarla a revisión. Revisión de nueva versión con precios reales en QA controlado y rol permitido.
- Merge a producción: no ejecutar hasta CI PASS + QA visual del flujo del nuevo módulo.


## Ajuste UX aprobado — Expediente unificado en tres pestañas

Mantener separados los modelos de datos de `romax_opportunity_analyses` y `romax_opportunity_quote_versions`, pero mostrar una sola navegación dentro de Oportunidades → Análisis de oportunidad:
1. **Análisis técnico**: servicio, alcance, partidas, especificaciones, información faltante, Excel piloto y guardado de versiones técnicas. No muestra el editor de precios.
2. **Cotización económica**: las mismas partidas **desde el análisis persistido** con precios unitarios y total, sin un segundo formulario técnico; guardar versión económica sigue siendo explícito.
3. **PDF e historial**: versiones de cotización, PDF por snapshot y acciones de aprobación (solo versiones no simuladas); también historial/comparación de versiones técnicas.

El nuevo `WorkspaceTab` es estado de navegación local y **no genera nuevas versiones al cambiar pestaña**. El componente de cotización permanece montado **una sola vez**, compartiendo edición e historial para no perder precios no guardados al navegar. Los modelos de datos, políticas RLS, RPC, totales, roles, simulación no aprobable y generación PDF siguen sin cambios.

Validar en Preview autenticado el ciclo técnico → económico → PDF e historial → económico, confirmar que la V2 simulada permanece S/ 7,021 y que no se duplican partidas ni se generan versiones involuntarias. Verificar experiencia móvil y retorno al expediente. No fusionar hasta CI y QA visual de pestañas.
