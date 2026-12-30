# ROMAX / One Facility — Roadmap integral de cotización asistida por IA
**Versión:** 2026-12-05 · **Estado:** propuesta de priorización para validar con ROMAX · **Tipo:** documento maestro de continuidad (sin cambios funcionales)  
**Objetivo:** llevar solicitudes reales desde Gmail/TDR hasta cotización técnicamente defendible, valorizada por costos, revisada, aprobada, emitida y reutilizable como conocimiento histórico.

> Este documento **consolida** los planes de feedback operativo y recuperación inteligente del histórico. **No reemplaza ni reinicia** R1/R2/R3/R4 ya desarrollados. Ante discrepancias, verificar primero las ramas y migraciones vigentes. No incorporar datos personales, importes reales de documentos privados ni adjuntos originales en GitHub.

## 1. Qué cambia con el feedback de César

**Problema principal:** saber la cantidad de partidas no significa saber cotizarlas; hay información técnicamente indispensable que **varía por tipo de servicio**. El ejemplo del fluxómetro demuestra que no corresponde una lista única de medidas/metrados para todo TDR. El ejemplo de mallas UTP demuestra que siete unidades sin dimensiones o sistema de fijación pueden ser insuficientes. El antecedente histórico puede complementar datos, pero no sustituir una comprobación relevante de las condiciones actuales.

**Principio de diseño:** la IA interpreta el TDR, recupera antecedentes equivalentes **con evidencia**, decide qué parámetros son relevantes y propone información faltante o visita; un motor determinista calcula; un responsable técnico-comercial revisa. No hay aprobación ni envío autónomos en el primer GO. El histórico se recupera mediante búsqueda contextual, **no** mediante reentrenamiento automático por cada cotización.

### Ajustes vs mejoras

| Código | Hallazgo / capacidad | Tipo | Prioridad | Resultado esperado |
|---|---|---|---|---|
| TEC-01 | Evaluación contextual de datos mínimos por servicio, no checklist universal | Ajuste funcional bloqueante | P0 | No se cotiza un alcance incompleto sin excepción motivada |
| ECO-01 | Desglose de costos: materiales, mano de obra, equipos, subcontratos, logística, indirectos, margen e IGV | Ajuste estructural | P0 | Precio auditable y rentabilidad calculable |
| HIST-01 | Reconectar, certificar y reutilizar histórico existente de propuestas | Mejora fundamental sobre R1 | P0 | Antecedentes comparables con calidad y procedencia |
| HIST-02 | Tipología de servicios y parámetros recuperables del histórico | Mejora IA/conocimiento | P0 | Criterios distintos para fluxómetro, mallas, cubierta, etc. |
| DOC-SEC | Procesamiento seguro y trazable de adjuntos, sin depender del piloto XLSX local | Ajuste técnico bloqueante para automatización | P0/P1 | Extracción fiable, evidencia y revisión humana |
| GMAIL-01 | Clasificación, falsos positivos, seguimientos y deduplicación | Ajuste operativo | P1 | Solicitudes válidas no perdidas |
| INT-01 | Reconocer Supplier / Ordon y otras notificaciones | Mejora de integración | P1 | Nuevas fuentes mapeadas al expediente sin crear duplicados |
| VIS-01 | Visita técnica/TDR editable y prellenado según faltantes | Mejora funcional | P1 | Completar datos y alimentar una nueva versión técnica |
| HIST-03 | Retroalimentación de correcciones y búsqueda por similitud | Mejora aprendizaje contextual | P1 | Recuperar criterio revisado y medir confianza |
| IA-02 | Sugerencias de costo, anomalías de margen, presupuestos y explicaciones | Mejora avanzada | P2 | Asistencia auditable sin precios inventados |
| UX-01 | Pipeline comercial, semáforos, matriz y exportación Excel | Mejora UX/reportes | P2 | Escalamiento operativo y seguimiento |
| DOC-01 | Emisión PDF/Excel, cláusulas, anexos, correlativo y envío controlado | Ajuste y ampliación de emisión | P1 | Documento aprobable/emitible con versionado |

> P0/P1/P2 son **priorizaciones propuestas**, no aprobaciones comerciales. El diagnóstico de la reunión no constituye certificación de funcionalidades o SLA.

## 2. Punto de partida: reutilizar sin duplicar

1. **Histórico R1:** existen esquemas `commercial_quote_history` y `commercial_quote_history_documents`, búsqueda protegida y piloto documentado de **25 PDFs de 2026**. Esos documentos no prueban adjudicación o ejecución. Correlativos duplicados y discrepancias de nombre/archivo deben permanecer visibles. Revalidar en Supabase la cantidad actual, atributos homologados, estado de revisión y disponibilidad real de extractos antes de desarrollar HIST-01.
2. **R2 catálogo/costos:** repositorio contiene materiales, proveedores, normalización de unidades, costos de mercado y diseño de precios comerciales (FII, vigencias, permisos). Existe referencia documental a 779 materiales con cobertura incompleta; **no asumir que todos tienen tarifa aprobada** ni volver a importar sin reconciliación. Distinguir costo de compra, tarifa comercial, venta y margen.
3. **R3 Gmail:** conexión, clasificación, importación confirmada, cliente/sede/contacto y detección/guardado de adjuntos ya han tenido QA; el procesamiento automático general y antivirus estuvieron limitados. El piloto local XLSX no equivale a extractor documental operativo.
4. **R4/QP-01:** análisis técnico versionado, cotización económica separada, PDF ROMAX y navegación en tres pestañas. Caso UTP: análisis técnico V1 de siete mallas y cotización **V2 simulada S/ 7,021.00**, jamás tratarla como tarifa real/aprobada. Versiones técnicas y económicas independientes, historial inmutable.
5. **Seguridad:** preservar RLS por organización, deduplicación, aislamiento entre clientes, acceso mínimo, trazabilidad por archivo, fuente, modelo y versión. No copiar históricos comerciales ni información privada al repositorio público.

Documentos de referencia (vivos; comprobar fecha y discrepancias):
- [Ruta maestra](ROMAX_RUTA_MAESTRA_COTIZACION_IA.md)
- [Plan maestro 27 requisitos](ROMAX-PLAN-MAESTRO-COTIZACIONES-IA-2026-11-30.md)
- [R1 histórico](ROMAX_R1D_HISTORICAL_QUOTES.md)
- [R2 precios comerciales](ROMAX_R2E2_COMMERCIAL_PRICING_DESIGN.md)
- [QP-01 cotización/PDF](ROMAX_QP01_QUOTE_V2_PDF_REVIEW_20261204.md)
- [Extracción y revisión](ROMAX_R3_GMAIL_4E_EXTRACTION_DESIGN.md)

## 3. Arquitectura objetivo

```mermaid
flowchart TD
 A[Correo / portal / TDR] --> B[Solicitud y adjuntos con evidencia]
 B --> C[Extracción segura y validación humana]
 C --> D[IA identifica servicio, cantidades y contexto]
 H[Histórico homologado, similitud y correcciones] --> D
 T[Catálogo de recursos, costos y tarifas validadas] --> E[Motor económico determinista]
 D --> F{Alcance suficiente para ESTE servicio}
 H --> F
 F -->|No| G[Aclaración / visita técnica / excepción justificada]
 G --> D
 F -->|Sí| E
 H --> E
 E --> I[Propuesta económica versionada]
 I --> J[Revisión comercial y técnica]
 J --> K[PDF / Excel / anexos]
 K --> L[Emisión autorizada y seguimiento]
 J --> M[Correcciones auditadas]
 L --> N[Resultado comercial / costo real cuando exista]
 M --> H
 N --> H
```

### Diferenciación de antecedentes
- **Propuesta histórica**: sirve como referencia, no es precio vigente, adjudicación ni rentabilidad real.
- **Cotización revisada/aprobada**: mejor indicio de validez comercial; aún no certifica ejecución.
- **Cotización adjudicada y ejecutada** con costos medidos: mejor señal para costos/rendimientos, si está acreditada.
- **Corrección humana**: conservar original, ajuste, autor/motivo, fecha, evidencia y contexto de aplicación; jamás convertirla automáticamente en regla global.
- La IA debe mostrar similitud, diferencias, fecha, moneda, fuente, confianza y advertencias; no mezclar datos de organizaciones.

## 4. Roadmap único por incrementos y dependencias

| Orden | Incremento | Tipo / prioridad | Entrega comprobable | Depende de |
|---|---|---|---|---|
| **00** | **BASE-00 — Auditoría de continuidad y contrato** | Ajuste P0 | Inventario de PR, migraciones, RLS, tablas R1/R2/R3/R4/QP; matriz de requisitos vs estado real y riesgos; datasets de QA | Ninguno |
| **01** | **HIST-01 — Certificación y homologación del histórico** | Mejora P0 | 25 antecedentes piloto auditados; catálogo de campos, fuente, estado comercial y calidad; búsqueda protegida reutilizada | BASE-00 |
| **02** | **HIST-02 — Taxonomía contextual de servicios** | Mejora P0 | Tipologías piloto (fluxómetros, mallas, cubierta/techos, trabajos repetitivos), parámetros críticos por contexto, evidencia y excepciones | HIST-01 |
| **03** | **TEC-01 — Evaluación inteligente del alcance** | Ajuste P0 | IA propone `ready_for_pricing`, faltantes, riesgos, necesidad de visita y justificación; humano valida | HIST-02; extracción disponible |
| **04** | **ECO-01 — Motor de costos por recursos y categorías** | Ajuste P0 | Materiales, mano de obra, jornadas, equipos, subcontratos, movilidad, viáticos, alojamiento, PDR/supervisor, indirectos, margen e IGV; costo vs venta | BASE-00; R2 homologado |
| **05** | **GO-01 — Cotización asistida real end-to-end** | Hito P0 | Una solicitud real con alcance validado → costo trazable → revisión humana → PDF/Excel consistente → aprobación; sin envío autónomo | TEC-01 + ECO-01 + DOC-SEC mínimo |
| **06** | **DOC-SEC — Extracción y evidencia de adjuntos operativa** | Ajuste P0/P1 | Cuarentena privada, escaneo o excepción acotada aprobada, extracción PDF/XLSX/DOCX/TXT, evidencias y auditoría; sin entrada insegura global | BASE-00; puede correr en paralelo con HIST |
| **07** | **VIS-01 — Visita técnica / TDR dinámico** | Mejora P1 | Checklist por servicio prellenado, fotos, medidas y confirmación; nueva versión técnica sin sobrescribir la anterior | TEC-01 |
| **08** | **HIST-03 — Búsqueda semántica y feedback** | Mejora P1 | Top antecedentes comparables, explicaciones, aceptación/corrección/rechazo, biblioteca de criterios versionados | HIST-01 + HIST-02 + GO-01 |
| **09** | **GMAIL-01 + INT-01 — Calidad de entrada y portales** | Ajuste + mejora P1 | Clasificador evaluado, seguimientos/deduplicación, Supplier/Ordon como fuente diferenciada | BASE-00; paralelo a TEC/ECO |
| **10** | **DOC-01 — Emisión formal, anexos y comunicaciones** | Ajuste + mejora P1 | Correlativo, plantillas, PDF/Excel coincidentes, aprobación, destinatarios y envío explícito confirmado | GO-01 |
| **11** | **IA-02 — Estimación y control avanzado** | Mejora P2 | Precios referenciales explicados, anomalías, rentabilidad y umbrales configurables, observabilidad IA | HIST-03 + ECO-01 + casos adjudicados |
| **12** | **UX-01 — Pipeline y analítica comercial** | Mejora P2 | Tablero, alertas de plazos, embudo, matriz y exportaciones | GO-01 + capturas de resultado |
| **13** | **GO-02 — Escalamiento gradual** | Hito | Varias familias de servicios, evaluación ciega, uso supervisado, KPIs y capacitación | GO-01 + HIST-03 + DOC-01 |

**Regla de secuencia:** el orden de números es de control y documentación, **no** significa ejecutar todo en serie. HIST-01, DOC-SEC y diagnóstico económico de R2 pueden avanzar en paralelo tras BASE-00. TEC-01 requiere al menos un histórico usable y criterios por servicio; GO-01 exige los tres pilares. No empezar IA-02 con tarifas incompletas.

## 5. Lotes de implementación sugeridos (un PR por lote, sin duplicar módulos)

| Lote | Contenido | Responsable funcional sugerido | Gate de cierre |
|---|---|---|---|
| **L0** | BASE-00 + diseño detallado HIST-01 y TEC-01 | Liderazgo ROMAX + responsable de arquitectura | Inventario actual, 10 casos benchmark, contratos aprobados |
| **L1** | HIST-01 + HIST-02 (primero recuperación determinista y atributos estructurados) | ROMAX valida especialidades; desarrollo backend | Antecedentes con fuente y estado comprobados, aislamiento RLS |
| **L2** | TEC-01 + DOC-SEC mínimo | Responsable técnico ROMAX valida faltantes; desarrollo IA | Reglas contextuales, evidencia, no aprobar alcance incompleto sin excepción |
| **L3** | ECO-01 + reconciliación R2 | Responsable de costos/pricing; desarrollo económico | Cálculos reproducibles, sin doble margen, precios vigentes/no vigentes diferenciados |
| **L4** | GO-01 + ajustes PDF, Excel, aprobaciones | Responsable comercial + QA | Cotización real trazable con visto bueno humano |
| **L5** | VIS-01 + HIST-03 + GMAIL-01/INT-01 (submódulos independientes) | Operaciones/ventas + desarrollo | Visita, feedback y nuevas fuentes probados |
| **L6** | DOC-01 + IA-02 + UX-01 + GO-02 | Gerencia comercial y QA | Piloto ampliado con métricas aceptadas |

La asignación de personas es **propuesta**, no acuerdo de recursos.

## 6. Contratos funcionales y ejemplos de evaluación

### Ejemplo A — 2 fluxómetros
- Detectar que es reposición de equipo sanitario, no trabajo por m².
- Preguntar por modelo/compatibilidad, cantidad, estado de conexión y condiciones especiales **solo si afectan la estimación**.
- Recuperar cotizaciones equivalentes y sus atributos; si el modelo de equipo y condiciones coinciden, sugerir cotizar sin visita, **con evidencia y revisión**.
- Nunca extrapolar una tarifa antigua sin vigencia, ciudad o alcance equivalente.

### Ejemplo B — 7 mallas UTP Lima Norte
- Conservar el alcance original: siete ubicaciones. La hipótesis «1 malla/ambiente» requiere confirmación.
- Dimensiones, material/tipo de hilo, anclajes y accesibilidad pueden ser críticos. Ante la falta de datos, solicitar aclaración o visita antes de una cotización **real**.
- La cotización V2 existente por S/ 7,021 es **simulación** y no antecedente de precio aprobado.

### Ejemplo C — Cubierta/techo TR4
- Evaluar m², espesores/estructura, acceso, altura, seguridad, rendimiento y movilización; buscar antecedentes solo si son comparables.
- Detectar coste anormal sin sustituir juicio técnico.

### Contrato IA mínimo
`service_family`, `scope_items[]`, `quantity`, `unit`, `relevant_parameters[]` (obligatoriedad **contextual**), `observed_values`, `missing_values`, `evidence_refs[]`, `similar_quotes[]`, `comparability_warnings[]`, `confidence`, `visit_recommended`, `ready_for_pricing`, `human_decision`, `override_reason`, `prompt/model_version`.

**Separar** campos extraídos de campos inferidos y de campos confirmados por humano. El backend aplica permisos, cálculos, versiones y bloqueos: **la IA no escribe precios aprobados** ni decide emisiones.

## 7. Evaluación, QA y gates de GO

- **Dataset de aceptación**: al menos 10 casos representativos, idealmente con fluxómetro, UTP, techos, electricidad, multisede, documentos contradictorios, correo irrelevante, tarifas vencidas y ausencia de históricos. Separar casos usados como ejemplos de referencia de los usados para evaluar.
- **Histórico**: 100% de recomendaciones con identificación de fuente y estado; no usar un borrador como tarifa vigente; no confundir enviado con adjudicado.
- **Técnico**: identificar faltantes relevantes por tipo de servicio; medir falsos bloqueos (fluxómetro) y falsas liberaciones (mallas sin metrado). Toda excepción lleva responsable y justificación.
- **Economía**: exactitud aritmética 100% en casos de QA, jerarquías sin doble sumatoria, IGV/FII/margen diferenciados; sin precios inventados o doble margen. Verificar validez temporal y moneda.
- **Documentos**: evidencia por archivo/celda/página, contenido no confiable, límites de tamaño, aislamiento, controles de descarga. No marcar escaneado si no lo fue.
- **Proceso**: versionado inmutable, idempotencia, roles/RLS multiempresa, no emisión ni envío involuntarios; PDF/Excel consistentes.
- **Métricas piloto propuestas (ajustar con ROMAX)**: 0 envíos no autorizados; 0 cambios de versiones aprobadas; 100% trazabilidad de referencias aplicadas; 100% coherencia de totales; tasa de aceptación de sugerencias, tiempo de cotización y necesidad de visita medidos antes/después, no prometer un porcentaje de automatización sin línea base.
- **Gate técnico**: migraciones aditivas, pgTAP/RLS, pruebas de regresión, CI completo, QA en Preview y contraste de Supabase real; autorización explícita para Cloud/merge/producción por incremento.

## 8. Decisiones de negocio pendientes para César / ROMAX

| ID | Decisión | Propuesta a validar |
|---|---|---|
| F01 | ¿Qué familias de servicios priorizar? | Fluxómetros/sanitarios, mallas, techos y dos familias repetitivas del histórico |
| F02 | ¿Qué evidencia vuelve «comparable» una cotización? | Mismo servicio, unidad, alcance, geografía, condiciones y fecha |
| F03 | ¿Qué estatus histórico aporta confianza? | Separar enviado / aprobado / adjudicado / ejecutado, sin inferir equivalencias |
| F04 | ¿Quién valida nuevos parámetros y correcciones IA? | Responsable técnico designado, con historial; no autoaprendizaje irreversible |
| F05 | ¿Cuándo hay visita obligatoria y quién permite excepción? | Criterio por familia + riesgo + justificación y responsable |
| F06 | ¿Qué datos del TDR bloquean costo real? | Conjunto dinámico por servicio y complejidad |
| F07 | ¿Qué categorías y rendimientos usa ROMAX? | Taller de costo real: jornadas/noches, movilidad, recursos y subcontratos |
| F08 | ¿Qué margen y aprobación aplican? | Umbrales por línea/tipo; separar margen, FII y precio final |
| F09 | ¿Qué hacer ante tarifas vencidas o sin evidencia? | Alertar y bloquear uso automático; alternativa humana |
| F10 | ¿Qué condiciones activan envío? | Aprobación explícita y confirmación de destinatarios |
| F11 | ¿Qué feedback se convierte en regla aprobada? | Revisión humana + versión + evidencia + fecha |
| F12 | ¿Qué define éxito del GO-01 y plazo realista? | Casos reales, calidad, ahorro de tiempo y tolerancias aceptadas |

No tratar propuestas como decisiones cerradas. Resolver **F01–F08** antes del primer GO, en paralelo con L0/L1.

## 9. Resultado esperado de GO-01: primer circuito verificable

**Solicitud real de Gmail/TDR → expediente cliente/sede/contacto → adjuntos extraídos y revisados → IA con referencias históricas → criterios técnicos por servicio → faltantes/visita (o excepción motivada) → catálogo y costos reales → precio y margen → borrador versionado → revisión humana → PDF ROMAX y Excel consistentes.**

En GO-01 el envío sigue siendo manual/autorizado y los datos históricos no se «aprenden» automáticamente como verdad. El primer caso UTP demuestra el circuito de navegación/versión/PDF, pero **no** acredita costos reales ni análisis IA contextual.

## 10. Siguiente acción concreta

**Iniciar BASE-00/HIST-01 (auditoría read-only)** sobre `productization/mvp` y Supabase OneFacility:
1. Inventariar las 25 cotizaciones piloto y el estado actual de tablas `commercial_quote_history`, documentos, líneas, tarifas y catálogo; comparar cobertura, calidad y duplicados.
2. Definir esquema mínimo de `service_family`, `historical_case_features`, estados verificados, `source_ref` y criterios de similitud, **reutilizando** R1; no crear tablas nuevas hasta contrastar las presentes.
3. Seleccionar diez casos benchmark con ROMAX y preparar ficha de tres familias (fluxómetro, mallas, cubierta) para revisión de César.
4. Contrato de HIST-01/TEC-01, matriz de PR/migraciones y QA; solicitar autorización de implementación cuando el diseño esté aprobado.

**No ejecutar aquí** migraciones, importaciones masivas, activación IA, aprobaciones, merge ni Vercel. Este archivo es la línea base documental integrada de planificación.
