# ONE FACILITY ROMAX — Arquitectura maestra de IA comercial

**Fecha:** 11/12/2026 · **Estado:** **aprobado** por el propietario como hoja de ruta integral · **Base auditada:** `integration/romax-gmail-ia-03b`
(`productization/mvp` + HIST-01 + GMAIL-IA-01 a 03A) y conteos de solo lectura en Supabase Cloud del 11/12/2026.

Este documento no activa nada. Reúne en un solo lugar lo que existe, lo que falta y en qué orden
construirlo, **reutilizando los modelos actuales**. Continúa la numeración del roadmap del 05/12
(`HIST-02`, `TEC-01`, `ECO-01`, `DOC-SEC`, `GO-01`, `DOC-01`) y de la serie `GMAIL-IA`.

## 1. Objetivo

Automatizar progresivamente el proceso comercial completo: del correo recibido a la cotización
adjudicada, con una persona decidiendo precios, alcances y emisión.

## 2. Principios (reglas de negocio transversales)

1. **La IA interpreta y propone; One calcula; una persona decide.** La IA no escribe precios, no aprueba, no envía.
2. **Un precio histórico es referencia, no tarifa.** Una tarifa necesita origen, fecha, moneda y vigencia.
3. **Sin evidencia no hay dato.** Cada propuesta de la IA cita el correo, la página o la celda.
4. **Versiones inmutables.** Corregir crea una versión nueva; el original se conserva.
5. **Ante la duda, revisión humana.** Remitente no autenticado, coincidencia ambigua o confianza baja no producen efectos.
6. **Todo apagado por defecto.** Cada capacidad tiene su interruptor y su autorización.
7. **Aislamiento por organización** (RLS) y datos de clientes fuera del repositorio público.
8. **El contenido de correos y adjuntos no es de confianza:** nunca se ejecutan sus instrucciones ni se abren sus enlaces.

### Criterios de priorización aprobados (11/12/2026)

1. El desarrollo **no espera** a que los 772 recursos del catálogo tengan tarifa.
2. Materiales, servicios y tarifas se priorizan según las necesidades comerciales.
3. Se permiten **propuestas técnicas parciales** cuando falten precios validados.
4. La búsqueda de servicios históricos similares se desarrolla de forma progresiva.
5. La validación humana de importes y la emisión de cotizaciones se mantienen.
6. La retroalimentación y el aprendizaje continuo forman parte del alcance final.

## 3. Esquema maestro

```mermaid
flowchart TD
  G[Gmail] -->|1. cada 5 min| Q[Cola persistente<br/>romax_gmail_ai_queue]
  Q -->|2. Gemini clasifica| P{Política determinista<br/>+ remitente autenticado}
  P -->|dudoso| AL[Alerta para revisión humana]
  P -->|solicitud o seguimiento| O[3. Oportunidad<br/>romax_opportunities]
  O --> ID[4. Cliente, sede y contacto<br/>commercial_clients]
  O --> DOC[5. Adjuntos: extracción<br/>romax_extract_private]
  ID --> AN
  DOC --> AN[Análisis técnico<br/>romax_opportunity_analyses]
  H[(6. Histórico<br/>commercial_quote_history)] --> SIM[8. Servicios similares]
  SIM --> AN
  C[(7. Catálogo y tarifas<br/>provider_cost_*)] --> ECO
  AN --> ECO[9. Propuesta económica<br/>motor determinista]
  SIM --> ECO
  ECO --> V{10. Validación humana}
  V --> PDF[11. PDF comercial]
  PDF --> S[12. Seguimiento, reajustes, adjudicación]
  V --> FB[13. Correcciones]
  S --> FB
  FB --> H
  FB -.ejemplos validados.-> P
```

## 4. Estado resumido

| # | Componente | Estado | Lo principal que falta |
|---|---|---|---|
| 1 | Sincronización cada 5 minutos | 🟡 En Cloud el esquema (`IA-04`), sin activar | Despliegue del worker y programación |
| 2 | Clasificación con Gemini | 🟡 Piloto de 30 completado; IA operativa apagada | Activación con supervisión humana |
| 3 | Oportunidades y seguimientos | 🟡 Motor y bandeja «Por evaluar» construidos, sin activar | Activar la sincronización y después la clasificación |
| 4 | Clientes, sedes y contactos | 🟡 Identificación (`ID-01`) construida, sin activar | Aplicar, encender y medir |
| 5 | Documentos | 🟡 Lectores y revisión construidos | Entorno que ejecute los lectores; interpretación con IA |
| 6 | Histórico | 🟡 25 cotizaciones cargadas | Revisar precios y partidas |
| 7 | Catálogo y tarifas | 🔴 Catálogo sin precios | Tarifas aprobadas |
| 8 | Servicios similares | 🔴 No existe | Tipología y búsqueda |
| 9 | Propuesta técnica y económica | 🟠 Solo manual | Generación asistida y motor de costos |
| 10 | Validación humana | 🟡 Flujo básico operativo | Permisos y bloqueos por calidad del dato |
| 11 | PDF comercial | 🟠 Plantilla atada a un caso piloto | Plantilla general, correlativo |
| 12 | Seguimiento y adjudicación | 🔴 No existe | Estados posteriores a la aprobación |
| 13 | Retroalimentación | 🟠 Solo clasificación | Conectar correcciones y resultados con el histórico |

## 5. Hallazgos que condicionan el plan

Conteos en Cloud el 11/12/2026:

1. **Hay 772 recursos en el catálogo y 1 sola tarifa aprobada.** Limita la valorización, no el desarrollo: la propuesta técnica avanza sin precios y las tarifas se cargan por prioridad comercial.
2. **Las 25 cotizaciones históricas constan como ventas confirmadas, pero 0 tienen el precio verificado y no hay ninguna revisión de partidas.** Sirven como referencia de alcance; todavía no como referencia de precio.
3. **El PDF actual contiene textos fijos del caso piloto de mallas** (`RomaxQuotationPdf.tsx`). No sirve para otro servicio sin generalizarlo.
4. **Los 4 análisis técnicos existentes son manuales.** `romax_opportunity_analyses.source_type` ya admite `ai`, pero nada lo usa.
5. **La regla «quien crea una tarifa no puede aprobarla» bloquea a una organización con un solo responsable.** Hace falta un segundo validador o una política explícita.

## 6. Componentes

### 6.1 Sincronización automática de Gmail cada 5 minutos

- **Existe:** conexión OAuth de solo lectura (`romax-gmail-connection`, tabla `romax_gmail_connections`); sincronización incremental con cursor y recuperación hasta 7 días (`ai-sync.ts`, `romax_gmail_ai_cursors`, `romax_gmail_ai_ingest`); cola durable con reintentos y arriendos (`romax_gmail_ai_queue`); función `romax-gmail-ai-worker` autenticada por secreto.
- **Construido en `IA-04`:** interruptores independientes (apagados), turno exclusivo, registro de ejecuciones, tope de presupuesto y scripts de programación (`docs/ROMAX_GMAIL_IA_04.md`).
- **Falta:** desplegar el worker, programar la invocación cada 5 minutos (cada paso con autorización) y un aviso automático cuando la sincronización se detenga. La migración de `IA-04` ya está en Cloud.
- **Gemini:** no interviene; con la clasificación apagada el worker solo encola.
- **Reglas:** la primera ejecución parte de «ahora» (sin importación masiva); ningún correo se procesa dos veces.
- **Dependencias:** 6.2 medido; pantalla de alertas (6.3).
- **Aceptación:** 7 días con ≥ 99 % de ejecuciones correctas; atraso máximo de 10 minutos; 0 mensajes duplicados o perdidos frente a Gmail.
- **Incremento:** `GMAIL-IA-04`.

### 6.2 Clasificación inteligente con Gemini

- **Existe:** adaptador independiente del proveedor (`ai-provider.ts`, `ai-gemini.ts`); política determinista (`ai-policy.ts`); verificación SPF/DKIM/DMARC (`ai-sender-auth.ts`); presupuesto y consumo (`romax_gmail_ai_usage`); evaluación en modo sombra con etiquetado a ciegas (`romax-gmail-ai-shadow`, tablas `romax_ai_shadow_*`, pestaña «Evaluación IA»); clasificador por reglas anterior (`preview.ts`) como comparación.
- **Falta:** activar la clasificación operativa con supervisión humana y usar las correcciones del personal para ajustar las instrucciones.
- **Gemini:** modelo 3.1 Flash-Lite, salida estructurada, texto enmascarado, sin herramientas ni acciones.
- **Reglas:** la IA devuelve una intención con evidencia; la política decide. Respuesta inválida o remitente dudoso → persona.
- **Dependencias:** aceptar o mejorar el enmascarado (hoy no oculta nombres).
- **Referencia de calidad (se vigila en el uso real):** recall ≥ 95 %, precisión ≥ 85 %, ninguna solicitud real descartada, ≥ 98 % de respuestas válidas.
- **Incrementos:** `GMAIL-IA-03C` (instalar sombra, completado), `03D` (piloto, completado). `03E` se eliminó por decisión del responsable (ver «Decisión del 12/12/2026»).
- **Estado 03D (12/12/2026):** piloto de 30 correos **completado** (`GMAIL_IA_03D5=PASS`): recall 100 %, precisión 90 %, 0 solicitudes descartadas, 30/30 respuestas válidas, USD 0,012 (`docs/ROMAX_GMAIL_IA_03D_PILOTO.md`, sección 7).

**Decisión del 12/12/2026 (responsable del proyecto):** se omite la evaluación adicional de 300 correos (`03E`) y no se toma otra muestra. La validación continúa con el uso real de One Facility y la retroalimentación del personal de ROMAX, con supervisión humana. La prioridad es terminar el flujo de cotización automática. **Riesgo aceptado:** la calidad no está validada de forma independiente; con 9 solicitudes en la muestra, el intervalo del 95 % es 70–100 % en recall y 60–98 % en precisión. **Condiciones que se mantienen:** enmascarado y privacidad; límites de USD 1 diario y USD 10 mensual (ya implementados en la reserva operativa); trazabilidad de cada decisión; creación automática de oportunidades apagada (`auto_actions_enabled`) hasta autorización expresa.

### 6.3 Creación de oportunidades y vinculación de seguimientos

- **Existe:** `romax_opportunities`; motor transaccional (`romax_gmail_ai_apply`, `romax_gmail_ai_match` por conversación y referencia `SC-`/`RMX-`); decisiones y trazabilidad (`romax_gmail_ai_decisions`, `romax_gmail_ai_trace`); alertas (`romax_gmail_ai_alerts`); importación manual confirmada (`romax_confirm_gmail_import`); lista y ficha (`OpportunitiesView.tsx`, `RequestDetail.tsx`); versiones de la solicitud (`romax_request_revisions`).
- **Bandeja «Por evaluar» (`03F`, construida):** crear, vincular o descartar, con clasificación corregida y motivo (`docs/ROMAX_GMAIL_IA_03F.md`).
- **Comportamiento confirmado:** solicitudes claras crean oportunidades al autorizar la activación; seguimientos claros se vinculan; lo ambiguo va a una persona; publicidad, spam y lo ajeno queda fuera de la bandeja habitual sin borrarse de Gmail.
- **Falta:** ajustes de política (sección 3 de ese documento); activación gradual. Las migraciones de `01` y `03F` ya están en Cloud (12/12/2026).
- **Gemini:** solo aporta la intención y las referencias.
- **Reglas:** automatización apagada por organización (`auto_actions_enabled`); coincidencia ambigua → alerta; la base solo puede volver una decisión más conservadora.
- **Dependencias:** 6.2 aprobado.
- **Aceptación:** 0 oportunidades duplicadas; 100 % con evidencia; toda alerta puede resolverse desde la pantalla; reversión apagando un ajuste.
- **Incrementos:** `GMAIL-IA-03F` (completado), `GMAIL-IA-04` (completado, sin activar), `GMAIL-IA-05` (filtro comercial, exclusiones recuperables y reglas por corrección humana, construido; `docs/ROMAX_GMAIL_IA_05.md`). **Siguiente:** activación supervisada (`docs/ROMAX_GMAIL_IA_ACT.md`); antes de clasificar correo real hay que fusionar y desplegar el enmascarado operativo (`ACT-03a`, PR #189).

**Migraciones en Cloud** (el número del repositorio y el registrado en Cloud no coinciden; no reaplicar):

| Repositorio | Cloud | Contenido |
| --- | --- | --- |
| `20261211170904` | `20261211170904` | Evaluación en modo sombra |
| `20261211190000` | `20261212155721` | Base operativa Gmail-IA |
| `20261212120000` | `20261212155733` | Bandeja «Por evaluar» |
| `20261212180000` | `20261212161324` | Interruptores y ejecuciones |
| `20261212200000` | `20261212162648` | Exclusiones y reglas por corrección |

### 6.4 Identificación de clientes, sedes y contactos

- **Existe:** `commercial_clients`, `commercial_client_sites`, `commercial_client_contacts`, `commercial_client_contact_sites` y altas manuales.
- **`ID-01` construido, sin aplicar en Cloud ni desplegado** (`docs/ROMAX_ID_01.md`): al nacer una solicitud, reglas en la base proponen cliente, sede y contacto en `suggested_match`; una persona confirma, corrige o rechaza. Añade alias de cliente.
- **Falta:** aplicar la migración y encender `VITE_ROMAX_IDENTIFICATION_ENABLED` con autorización; medir con uso real.
- **Gemini:** no se usa. Futuro: solo cuando las reglas no basten (sin propuesta o ambigua), con enmascarado y autorización aparte.
- **Aceptación:** con uso real, ≥ 90 % de clientes propuestos correctos y 0 vinculaciones sin persona.

### 6.5 Extracción y análisis técnico de documentos

- **Existe:** descubrimiento, cuarentena y descarga de adjuntos (`attachments.ts`, `quarantine.ts`, `romax_opportunity_attachments`); cola y evidencia (`romax_extract_private`, `romax_extract_*`); lectores deterministas de PDF con texto, XLSX, DOCX y TXT (`workers/romax-extraction/`); revisión humana de propuestas (`RequestExtraction.tsx`, `ExtractionReview.tsx`, tras `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED`).
- **Falta:** un entorno aislado que ejecute los lectores sobre archivos reales (hoy solo corren en CI); análisis antivirus o una excepción aprobada; pasar lo aceptado al análisis técnico; OCR para escaneados e imágenes (CAD fuera de alcance).
- **Gemini:** recibe solo el **texto ya extraído y enmascarado**, no el archivo; devuelve partidas, cantidades, unidades, restricciones y faltantes, cada una apuntando a su bloque de evidencia. Escribe un análisis `source_type='ai'` en borrador.
- **Reglas:** cantidad ambigua → vacía, no inventada; nada pasa al análisis sin aceptación humana.
- **Dependencias:** decisión sobre dónde alojar el lector (no en el servidor compartido sin autorización) y sobre archivos sin antivirus.
- **Aceptación:** 100 % de propuestas con página o celda de origen; pruebas de archivos hostiles en verde; en 10 documentos de referencia, ≥ 90 % de partidas recuperadas.
- **Incrementos:** `DOC-SEC` (ejecución segura), `DOC-IA-01` (interpretación).

### 6.6 Consulta del histórico de cotizaciones

- **Existe:** `commercial_quote_history` y sus tablas de documentos, secciones, partidas, componentes de costo y extractos; confirmación de venta y revisión de partidas (`commercial_quote_sale_confirmations`, `commercial_quote_line_reviews`); consulta con filtros (`CommercialQuoteHistoryView.tsx`, `lib/commercialQuoteHistory.ts`).
- **Falta:** verificar precios y revisar partidas de las 25; incorporar las cotizaciones nuevas aprobadas y adjudicadas (ver 6.13).
- **Gemini:** ninguna en la consulta. Puede proponer la clasificación de partidas para que una persona la confirme.
- **Reglas:** venta confirmada ≠ precio verificado ≠ costo ejecutado; los tres estados se muestran por separado.
- **Dependencias:** tiempo de un responsable de ROMAX para la revisión.
- **Aceptación:** 25 de 25 con precio en `verified` o `needs_review` motivado; partidas de las familias piloto revisadas.
- **Incremento:** `HIST-01R` (revisión; sin código nuevo).

### 6.7 Catálogo de materiales, servicios, unidades y tarifas

- **Existe:** `provider_cost_categories`, `_units`, `_items`, `_suppliers`, `_rates` (versionadas, con tipo de cambio e impuesto), `_settings`; familias y subfamilias; normalización de unidades; capacidades por usuario (`provider_pricing_access_grants`); interfaz (`CostCatalogView.tsx`, `CostRatesPanel.tsx`, `RomaxMaterialCatalogPanel.tsx`, `PricingRulesPanel.tsx`).
- **Falta:** tarifas aprobadas y vigentes, empezando por lo que más se cotiza; tarifario de servicios y mano de obra; segundo validador.
- **Gemini:** puede sugerir a qué recurso del catálogo corresponde una partida (`suggested_cost_item_id`). **Nunca propone un precio.**
- **Reglas:** costo, tarifa de venta y precio congelado en la cotización son distintos; no aplicar margen dos veces; tarifa vencida no se usa.
- **Dependencias:** decisiones de ROMAX sobre márgenes, vigencias y quién aprueba.
- **Aceptación:** lista priorizada por frecuencia comercial y revisada cada mes; meta de ≥ 80 % de las partidas de las familias piloto con tarifa vigente, sin que bloquee otros incrementos.
- **Incremento:** `ECO-00` (carga progresiva de tarifas prioritarias).

### 6.8 Identificación de servicios similares ya cotizados

- **Existe:** los datos (6.6) y los filtros por texto. No hay similitud ni tipología.
- **Falta:** familia de servicio y parámetros comparables sobre el histórico existente (columnas o tabla anexa a `commercial_quote_history`, sin copiar datos); búsqueda.
- **Gemini:** propone la familia y los parámetros de la solicitud y explica en qué se parece y en qué difiere cada antecedente. La búsqueda inicial es por familia, unidad y texto en Postgres; vectores solo si la evaluación muestra que no basta.
- **Reglas:** cada antecedente muestra fecha, moneda, estado y diferencias; un antecedente no sustituye verificar las condiciones actuales.
- **Dependencias:** 6.6 revisado.
- **Aceptación:** en 10 casos de referencia, el antecedente que elegiría el cotizador aparece entre los 3 primeros en al menos 8.
- **Incrementos:** `HIST-02` (tipología), `HIST-03` (búsqueda).

### 6.9 Generación de propuestas técnicas y económicas

- **Existe:** análisis técnico versionado con partidas (`OpportunityAnalysisView.tsx`, `romax_save_opportunity_analysis_v2`); cotización económica versionada con precios tecleados y totales calculados en la base (`RomaxOpportunityQuotation.tsx`, `romax_save_quote_draft`).
- **Falta:** borrador técnico generado; evaluación de «datos suficientes» por familia; costos por recurso (materiales, mano de obra, equipos, subcontratos, logística, indirectos, margen).
- **Gemini:** redacta alcance, partidas, faltantes, riesgos y necesidad de visita, a partir de solicitud, documentos y antecedentes. El precio lo calcula el motor con tarifas del catálogo.
- **Reglas:** se entrega propuesta técnica aunque falten precios: la partida sin tarifa validada queda marcada «pendiente de precio», sin inventar importe, y la cotización no puede aprobarse ni emitirse como completa hasta que una persona la resuelva. Un alcance incompleto no se valoriza salvo excepción con responsable y motivo.
- **Dependencias:** para la propuesta técnica, 6.3. Documentos (6.5), tarifas (6.7) y similares (6.8) la mejoran a medida que estén disponibles.
- **Aceptación:** exactitud aritmética 100 %; 100 % de precios con origen; en 10 casos, el cotizador acepta con correcciones menores al menos 7 borradores técnicos.
- **Incrementos:** `TEC-01` (alcance), `ECO-01` (motor de costos).
- **En repositorio, apagado:** primer corte de `TEC-01` a partir de propuestas documentales revisadas
  (`ROMAX_QUOTE_ASSIST.md`).

### 6.10 Validación humana de precios, alcances y emisión

- **Existe:** estados `draft → in_review → approved / rejected` (`romax_review_quote`); una simulación no puede aprobarse; las cotizaciones aprobadas no se sobrescriben; roles `owner`, `admin`, `manager`, `quote_manager`.
- **Falta:** ver junto a cada precio su origen y vigencia; bloquear la aprobación con partidas sin respaldo; definir si el autor puede aprobar su propia cotización.
- **Gemini:** ninguna. Esta etapa es exclusivamente humana.
- **Reglas:** sin aprobación no hay emisión; cada decisión registra quién, cuándo y por qué.
- **Dependencias:** 6.9.
- **Aceptación:** 0 cotizaciones emitidas sin aprobación; 100 % de excepciones con motivo.
- **Incremento:** `CTRL-01`.

### 6.11 Generación del PDF comercial

- **Existe:** generación en el navegador (`RomaxQuotationPdf.tsx`) desde la versión guardada, con marca de simulación.
- **Falta:** quitar los textos fijos del caso piloto; condiciones y cláusulas editables y guardadas con la versión; correlativo; conservar el archivo emitido; Excel y anexos.
- **Gemini:** puede redactar un texto descriptivo que una persona revisa antes de guardar la versión.
- **Reglas:** el PDF sale de una versión inmutable; sus totales coinciden con la base.
- **Dependencias:** 6.10; formato oficial y cláusulas de ROMAX.
- **Aceptación:** tres familias de servicio generan un PDF correcto sin cambios de código; regenerar una versión da el mismo contenido.
- **Incremento:** `DOC-01`.

### 6.12 Seguimiento, reajustes y adjudicaciones

- **Existe:** estado `quoted` en la oportunidad; la IA reconoce seguimientos y los vincula; el clasificador por reglas detecta pedidos de ajuste.
- **Falta:** registrar envío, observaciones, reajuste (nueva versión enlazada), adjudicación o pérdida con motivo, orden de compra y alertas de plazo.
- **Gemini:** propone, desde un correo de seguimiento, «pide reajuste», «adjudica» o «rechaza», con evidencia. Una persona confirma.
- **Reglas:** el envío es manual en esta fase (el acceso a Gmail es de solo lectura); un resultado comercial nunca se infiere sin confirmación.
- **Dependencias:** 6.3, 6.11. Reutilizar `organization_notifications` para los avisos.
- **Aceptación:** toda cotización emitida tiene un estado vigente y responsable; los reajustes conservan la cadena de versiones.
- **Incremento:** `COM-01`.

### 6.13 Retroalimentación con correcciones y cotizaciones confirmadas

- **Existe:** correcciones de clasificación versionadas (`romax_ai_shadow_examples`); revisión de extracciones (`romax_extract_review_human`); revisión de partidas históricas.
- **Falta:** que una cotización adjudicada entre al histórico con su procedencia; registrar qué cambió la persona respecto del borrador de la IA; medir aceptación.
- **Gemini:** recibe ejemplos y antecedentes **recuperados al momento**; no se reentrena ningún modelo.
- **Reglas:** los casos usados como ejemplo no se usan para evaluar; una corrección no se vuelve regla general sin aprobación.
- **Dependencias:** 6.12.
- **Aceptación:** 100 % de adjudicadas disponibles como antecedente; tasa de aceptación de sugerencias medida por mes.
- **Incremento:** `FB-01`.

## 7. Integración común de Gemini

| Aspecto | Regla |
| --- | --- |
| Punto único | Todas las llamadas pasan por `ai-provider.ts` (cambiar de proveedor no cambia el negocio) |
| Configuración | Solo en secretos de Supabase |
| Entrada | Texto enmascarado y acotado; nunca archivos ni credenciales |
| Salida | JSON validado contra esquema; si no cumple, va a una persona |
| Permisos | Sin herramientas ni acceso a la base; el servidor decide y escribe |
| Costo | Reserva antes de llamar; tope por organización |
| Trazabilidad | Modelo, versión de instrucciones, evidencia y consumo guardados |
| Calidad | Cada capacidad nueva empieza con supervisión humana y registra las correcciones; no se exigen evaluaciones adicionales salvo decisión del responsable |

## 8. Orden de incrementos

| Fase | Incrementos | Resultado visible | Depende de |
| --- | --- | --- | --- |
| **0. Consolidar** ✅ | `GMAIL-IA-03B` | HIST-01 e IA en `productization/mvp`, todo apagado | Completado el 11/12/2026 |
| **1. Entrada confiable** ✅ | `03C`, `03D` | Piloto: Gemini detectó las 9 solicitudes de la muestra | Completado el 12/12/2026 |
| **2. Entrada supervisada** | `03F`, `GMAIL-IA-04`, `GMAIL-IA-05`, `ID-01` | Alertas que el personal resuelve y, después, oportunidades creadas solas | Fase 1 |
| **3. Conocimiento** (en paralelo desde ya) | `HIST-01R`, `ECO-00`, `HIST-02` | Precios verificados, tarifas y familias de servicio | Trabajo de ROMAX |
| **4. Documentos** | `DOC-SEC`, `DOC-IA-01` | Partidas extraídas de adjuntos | Decisión de alojamiento |
| **5. Cotización asistida** | `TEC-01` (admite propuestas parciales), `HIST-03` (progresivo), `ECO-01`, `CTRL-01`, `DOC-01` | **`GO-01`: una solicitud real llega a PDF aprobado** | Fase 2; las fases 3 y 4 aportan de forma incremental |
| **6. Ciclo completo** | `COM-01`, `FB-01` | Seguimiento, adjudicación y aprendizaje | `GO-01` |

La fase 3 no depende del correo y avanza en paralelo, por prioridad comercial. Ningún incremento
espera a que el catálogo esté completo.

Cada incremento mantiene la misma disciplina: rama propia, PR borrador, CI, documentación y
autorización expresa para migraciones, despliegues y fusiones.

## 9. Decisiones que necesita ROMAX

| # | Decisión | Bloquea |
| --- | --- | --- |
| D1 | Familias de servicio prioritarias (sugerido: sanitarios, mallas, cubiertas) | `HIST-02`, `ECO-00` |
| D2 | Quién carga tarifas y quién las aprueba (hace falta una segunda persona o una excepción) | `ECO-00` |
| D3 | Política de márgenes, viáticos, movilidad y vigencia | `ECO-01` |
| D4 | Si los nombres de personas y empresas pueden enviarse a Gemini | `03D` |
| D5 | Dónde ejecutar la lectura de adjuntos y qué hacer sin antivirus | `DOC-SEC` |
| D6 | Formato oficial, cláusulas y correlativo de la cotización (hay uno repetido en el histórico: issue #175) | `DOC-01` |
| D7 | Quién puede aprobar y emitir; si el autor puede aprobar | `CTRL-01` |

## 10. Relación con documentos anteriores

Para la arquitectura de IA, este documento reúne y actualiza `ROMAX_RUTA_MAESTRA_COTIZACION_IA.md`,
`ROMAX-PLAN-MAESTRO-COTIZACIONES-IA-2026-11-30.md` (su matriz de 27 requisitos sigue vigente) y el
roadmap del 05/12 (PR #158, sin fusionar). El detalle de cada incremento GMAIL-IA está en
`ROMAX_GMAIL_IA_*.md`. No se auditaron las funcionalidades ajenas al proceso comercial.

## 11. GMAIL-V2 (14/12/2026)

Oportunidades queda en **Solicitudes** (Confirmadas, Por evaluar) y **Bandeja Gmail**, con
sincronización cada 30 minutos y manual, conversaciones, política de confirmación automática
`gmail-v2-p1` y corrección auditada. Desarrollado, sin desplegar; `auto_actions_enabled` apagado.
Detalle, pruebas, despliegue y rollback en `ROMAX_GMAIL_V2.md`.
