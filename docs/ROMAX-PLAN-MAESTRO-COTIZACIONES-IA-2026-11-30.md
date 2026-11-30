# ROMAX — Plan maestro de automatización de cotizaciones con IA

**Corte:** 2026-11-30. **Estado:** propuesta de continuidad para revisión. **Alcance:** One Facility, módulo comercial ROMAX.

## Objetivo y límites
Transformar correo y adjuntos en un borrador técnico-económico listo para revisión, aprobación y emisión. La IA interpreta y propone; el motor determinista calcula y valida. Automatización supervisada como primer entregable; emisión autónoma requiere autorización expresa. No se incluyen datos reales de clientes, credenciales ni documentos comerciales originales en este repositorio público.

## Punto de continuidad
Según registros previos (no auditoría actual): R1 homologación histórica avanzada; R2-E1.1 catálogo desarrollado; R2-E1.2 unidades requiere verificar cierre. R3-GMAIL.1 OAuth QA aprobado; .2 clasificación y sincronización con correctivos; .3 importación QA aprobado; R3-SOL.1 y .2 solicitud y versionado QA completado; R3-GMAIL.4F y 4F.2 descarga PDF/Excel/Word QA aprobado; R3-GMAIL.4E.1 a 3C procesamiento documental avanzado; R3-GMAIL.4E.4C PR #150 QA manual pendiente. Dos generaciones observadas (4 propuestas completas y 1 parcial); verificar conexión Gmail en Preview y aceptación/corrección/rechazo. R4-A.1 versionado técnico desarrollado previamente. Verificar ramas, CI, migraciones y despliegues antes de declarar cierres.

## Matriz de alcance del cliente
Referencia: matriz de 27 requisitos compartida el 19/11/2026. Los siguientes identificadores son trazabilidad funcional resumida, no certificación del estado actual.

| ID | Requisito | Bloque |
|---|---|---|
| 01 | Hospedaje automático | Económico |
| 02 | Viáticos | Económico |
| 03 | Pasajes a provincia | Económico |
| 04 | Unidad y precio de materiales | Catálogos |
| 05 | Referencias de mercado | Catálogos |
| 06 | Tarifas estandarizadas | Catálogos |
| 07 | Cabecera | Emisión |
| 08 | Contactos múltiples | Comunicaciones |
| 09 | Avisos y seguimiento | Comunicaciones |
| 10 | Partidas y subpartidas | Económico |
| 11 | Nivel de valorización | Económico |
| 12 | Unidad y metrado | Económico |
| 13 | Tarifa o jornadas | Económico |
| 14 | Materiales y servicios | Económico |
| 15 | Tarifario de servicios | Catálogos |
| 16 | PDR y supervisor | Económico |
| 17 | Movilización por ciudad | Económico |
| 18 | Cláusulas y resumen | Emisión |
| 19 | PDF, Excel y anexos | Emisión |
| 20 | Documento final ROMAX | Emisión |
| 21 | Correlativo y aprobadores | Control |
| 22 | Edición, revisión y aprobación | Control |
| 23 | Dashboard comercial | KPI |
| 24 | Metas y semáforos | KPI |
| 25 | Trabajo simultáneo | Control |
| 26 | Acceso privado | Seguridad |
| 27 | Rentabilidad y subcontratos | Económico |

## Arquitectura objetivo
```mermaid
flowchart TD
 A[Correo y adjuntos] --> B[Solicitud versionada]
 B --> C[Extracción con evidencia]
 C --> D[Análisis técnico IA]
 E[Históricos y catálogos aprobados] --> D
 D --> F[Partidas y recursos]
 E --> G[Motor económico determinista]
 F --> G
 G --> H{Datos completos?}
 H -->|No| I[Solicitar aclaración o tarifa]
 H -->|Sí| J[Borrador versionado]
 J --> K[Revisión y aprobación]
 K --> L[PDF Excel anexos]
 L --> M[Envío confirmado y seguimiento]
```
Aplicación Vercel; Supabase PostgreSQL/Auth/Storage/Edge Functions/RLS; Gmail API; proveedor IA desacoplado. Recuperación de conocimiento histórico y consultas de tarifas; no entrenamiento desde cero como requisito. Datos de documentos no confiables: impedir inyección de instrucciones y acciones externas. Preservar aislamiento de organizaciones, secretos de servidor, idempotencia y trazabilidad.

## Hoja de ruta propuesta
Identificadores nuevos provisionales: reconciliar con plan maestro existente antes de crear PR.

| Bloque | Incrementos | Entregables | Esfuerzo preliminar días-persona |
|---|---|---|---|
| 1 | R3-GMAIL.4E.4C–.8 | QA propuestas; consolidación multidocumento; contradicciones y faltantes; incorporación a solicitud; seguridad/regresión | 3–5 |
| 2 | R2-E1.2–1.4; E2.1–2.3; E3.1–3.3 | Unidades; referencias; tarifas materiales; servicios; mano de obra; logística; históricos; búsqueda semántica; aprobación/vigencia | 6–10 |
| 3 | R4-A.2–A.8 | Alcance; históricos similares; partidas; materiales/equipos; cuadrillas/rendimientos; faltantes; versión/aprobación | 5–9 |
| 4 | R5-ECO.1–10 | Jerarquía; valorización; tarifas; jornadas; hospedaje/viáticos; pasajes/movilidad; PDR/supervisión; márgenes; impuestos; pruebas | 10–16 |
| 5 | R6-IA.1–9 | Contratos estructurados; recuperación; generación; catálogo; cálculo; validación; borrador; regeneración; métricas | 6–10 |
| 6 | R7-CTRL.1–6 | Bandeja; toma atómica; reasignación; permisos; estados; auditoría/versiones | 4–7 |
| 7 | R8-DOC.1–8 | Cabecera; alcance; cláusulas; resumen; PDF; Excel; anexos; conservación | 5–8 |
| 8 | R9-COM.1–6; R9-KPI.1–3 | Contactos; resumen; correo; hilo; WhatsApp; estados; dashboard; calidad IA; metas | 4–7 |
| 9 | QA integral | Casos históricos, regresión, aceptación, despliegue autorizado y capacitación | 5–8 |

Total orientativo: 48–80 días-persona; excluye esperas y requiere recalibración con auditoría. Dos frentes: desarrollador actual cierra Gmail/IA/orquestación; nuevo desarrollador audita catálogos y construye tarifarios/motor económico, luego control y documentos. Coordinar contratos y migraciones para evitar colisiones.

## Ejemplos visuales conceptuales (datos ficticios)

### Extracción documental
| Campo | Propuesta | Evidencia | Acción |
|---|---|---|---|
| Servicio | Instalación de ventiladores | PDF p.3 | Aceptar/corregir/rechazar |
| Metrado | 12 UND | Excel B5 | Aceptar/corregir/rechazar |
| Ciudad | Sede de provincia | Correo | Aceptar/corregir/rechazar |
| Altura | Desconocida | Sin evidencia | Solicitar aclaración |

Cada generación conserva evidencia literal, historial y decisiones; no sobrescribe correcciones. Los datos críticos desconocidos bloquean valorización definitiva.

### Catálogo
Cable 2.5 mm², unidad metro: referencias ficticias 2.80/3.10/2.95 PEN. Costo aprobado 2.80; incremento sobre costo 20% => tarifa 3.36. Distinguir referencia, costo, tarifa de venta y precio congelado en versión. No duplicar margen ni inventar precios.

### Análisis técnico
```mermaid
flowchart TD
 A[Instalación de 12 ventiladores] --> B[Instalaciones eléctricas]
 A --> C[Montaje]
 B --> D[Cableado y protecciones]
 C --> E[Soportes y montaje]
 C --> F[Pruebas]
 A --> G[Cuadrilla estimada: 2 técnicos y 1 ayudante]
 G --> H[Validar altura, distancia y jornadas]
```

### Valorización jerárquica
| Partida | Modo directo | Modo subpartidas |
|---|---:|---:|
| Instalación | 68,000 | 60,000 (suma) |
| Eléctrica | Descriptiva | 20,000 |
| Montaje | Descriptiva | 35,000 |
| Pruebas | Descriptiva | 5,000 |
| Total | 68,000 | 60,000 |
Nunca sumar ambos niveles. Ejemplo logística: 2 técnicos a 180/día, ayudante 120/día, 3 jornadas: mano de obra 1,440; 3 personas x 3 noches x 90 = 810; viáticos 450; pasajes 720; total 3,420 PEN. Noches y jornadas deben ser independientes en producción.

### Rentabilidad
Venta = costo / (1 - margen). Ejemplo ficticio de costo 650 y margen sobre venta 35%: venta 1,000, utilidad 350. La política de márgenes propios/subcontratados y mixtos requiere confirmación. Tarifas de venta ya aprobadas no reciben margen por segunda vez.

### Control y emisión
```mermaid
stateDiagram-v2
 [*] --> Borrador
 Borrador --> Revision
 Revision --> Borrador: Corregir
 Revision --> Aprobada
 Aprobada --> Emitida
 Emitida --> Borrador: Nueva versión
```
La transición a borrador desde emitida crea una nueva versión; el original permanece inmutable. Toma exclusiva atómica; roles y RLS servidor. Ejemplo PDF: cabecera, alcance, instalaciones 8,500; montaje 12,000; pruebas 1,500; subtotal 22,000; IGV ilustrativo 18% 3,960; total 25,960 PEN. No exponer costos internos ni márgenes. Exportación Excel debe coincidir con PDF. Borrador de correo no equivale a envío; registrar confirmación y destinatarios.

## Decisiones funcionales abiertas (propuestas para taller)
| ID | Pregunta |
|---|---|
| D01 | ¿Quién aprueba precios y tarifas maestros? |
| D02 | ¿Frecuencia de actualización de referencias? |
| D03 | ¿Variación por ciudad, sede, proveedor, volumen? |
| D04 | ¿Consulta automática de proveedores externos? |
| D05 | ¿Caducidad de tarifas y tratamiento de vencidas? |
| D06 | ¿Quién modifica tarifa aplicada? |
| D07 | ¿Rendimientos por actividad, técnico o condiciones? |
| D08 | ¿Fracciones, extras y turnos nocturnos? |
| D09 | ¿Hospedaje por jornadas o noches? |
| D10 | ¿Conceptos incluidos en viáticos? |
| D11 | ¿Cuándo son obligatorios PDR y supervisor? |
| D12 | ¿Ciudad de origen del traslado? |
| D13 | ¿Distribución de costos generales? |
| D14 | ¿Márgenes mínimos, objetivos o sugeridos? |
| D15 | ¿Margen en trabajos mixtos? |
| D16 | ¿Rentabilidad por partida, grupo o total? |
| D17 | ¿Quién aprueba excepciones de margen? |
| D18 | ¿Indirectos, administrativos y contingencias? |
| D19 | ¿Descuentos, monedas y cambio? |
| D20 | ¿Servicios piloto automatizables? |
| D21 | ¿Puede IA estimar cantidades desconocidas? |
| D22 | ¿Campos obligatorios para presupuesto definitivo? |
| D23 | ¿Históricos válidos para recuperación? |
| D24 | ¿Cómo convertir correcciones en reglas aprobadas? |
| D25 | ¿IA puede preparar/enviar aclaraciones? |
| D26 | ¿Tolerancia frente a presupuesto manual? |
| D27 | ¿Roles de preparación, aprobación y emisión? |
| D28 | ¿Niveles según importe/margen? |
| D29 | ¿Cuándo liberar pedido asignado? |
| D30 | ¿Cuándo reservar correlativo? |
| D31 | ¿Cómo identificar revisiones emitidas? |
| D32 | ¿Qué casos permiten emisión autónoma? |
| D33 | ¿Plantilla única o variantes? |
| D34 | ¿Cláusulas obligatorias/editables? |
| D35 | ¿Excel cliente separado del interno? |
| D36 | ¿Anexos obligatorios o seleccionables? |
| D37 | ¿Cuenta y proveedor WhatsApp? |
| D38 | ¿Responsable de respuestas en ausencia? |
| D39 | ¿Volumen diario esperado? |
| D40 | ¿Tiempo objetivo? |
| D41 | ¿Presupuesto IA? |
| D42 | ¿KPI y umbrales de gerencia? |
| D43 | ¿Casos reales de aceptación? |

Priorizar D14, D15, D20–22, D26, D32 y D33. Las respuestas no se presuponen aprobadas.

## Contratos técnicos y QA
La IA retorna JSON validable: servicio, ubicación, partidas, cantidad/unidad, modo de cálculo, evidencia, estado de revisión, faltantes y ready_for_pricing. El backend resuelve referencias y calcula importes. Versionar modelo/prompt, datos de entrada, ejecución, costos, errores y decisiones. Reintentos idempotentes, límites, auditoría y aislamiento. No modificar versiones aprobadas.

QA mínimo: 01 importación Gmail; 02 descarte irrelevante; 03 PDF evidencia; 04 Excel metrados; 05 contradicciones; 06 históricos; 07 tarifa vigente; 08 precio faltante no inventado; 09 no doble sumatoria; 10 cambios cuadrilla; 11 conservar ajustes; 12 pasajes; 13 PDR no duplicado; 14 margen 35%; 15 no doble margen; 16 concurrencia; 17 idempotencia; 18 versión inmutable; 19 PDF multipágina; 20 Excel/PDF coincidentes; 21 acceso no autorizado; 22 borrador no enviado; 23 envío confirmado; 24 recuperación de IA; 25 flujo completo.

Seleccionar diez casos históricos de aceptación, separar casos de evaluación de los usados como referencia y comparar alcance, metrado, costos, margen y tiempo, no solo precio final. Objetivos propuestos: 100% exactitud aritmética, trazabilidad de datos utilizados, conservación de versiones y cobertura crítica; cero correlativos duplicados y envíos no autorizados; ≥85% asociación automática de materiales recurrentes, ≥80% propuestas aceptadas/con ajustes menores, ≥60% reducción de tiempo. Validar métricas con cliente.

## Incorporación del nuevo programador
1. Inventariar código/migraciones/PR y reconciliar 27 requisitos.
2. Verificar R2-E1.2 y catálogo existente.
3. Consolidar tarifas y unidades sin duplicar entidades One Facility.
4. Implementar logística, valorización jerárquica y rentabilidad con pruebas deterministas.
5. Integrar contratos con IA y luego aprobación, exportación y comunicaciones.
6. PR independientes, migraciones aditivas, pgTAP, CI, QA Preview, autorización explícita para Cloud/merge/producción.

## Cierre
El entregable requiere: Gmail y documentos verificados; solicitudes y análisis versionados; catálogo y tarifas piloto aprobados; IA técnica y motor económico integrados; borrador automático; control y aprobación; PDF/Excel; comunicaciones y KPI; QA histórico; despliegue autorizado y transferencia. Este documento es una versión Markdown de planificación con ejemplos sintéticos y diagramas, no el PDF binario ni una auditoría nueva del código. Los datos comerciales originales quedan fuera del repositorio público.
