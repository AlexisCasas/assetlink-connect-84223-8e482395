# ROMAX — BASE-00 · Auditoría de continuidad (read-only)
**Fecha de corte:** 05/12/2026, Lima · **Resultado:** `BASE00=AUDIT_COMPLETED_WITH_GAPS` · **Entornos:** GitHub `productization/mvp`, Supabase Cloud OneFacility, Vercel producción.  
**Propósito:** contrastar estado de la plataforma con el roadmap; evitar implementar nuevamente tablas, flujos o migraciones ya existentes y establecer gates de HIST-01/TEC-01/ECO-01.  
**Alcance de la auditoría:** consultas de metadatos/estadísticas y componentes de ROMAX, RLS/advisors y PR abiertos. **No** se realizaron migraciones, cambios de datos, Edge Function deployments ni merges/rollouts. Los números son un corte, no un inventario de datos exportado.

## 1. Dictamen ejecutivo

**GO de construcción de HIST-01 = CONDICIONAL.** Se puede avanzar con auditoría/calidad de histórico y contratos de recuperación, pero **NO** alimentar automáticamente cotizaciones reales con tarifas históricas todavía no verificadas ni habilitar extracción indiscriminada de adjuntos.

| Área | Evidencia actual | Juicio |
|---|---|---|
| Código/deploy | Rama `productization/mvp` HEAD `9777e9466f1174994bc4306eea51118d04581f72`. Vercel Production deployment `dpl_H5tKFi4PwPnhCLcufM7VJYEygKpF` READY mismo SHA. Dos releases anteriores READY identificados. | PASS de alineación Git SHA/deployment (no sustituye prueba funcional login/browser). |
| Migraciones | GitHub 126 archivos SQL; Supabase Cloud 126 registros. Coinciden por **versión** 114/126; hay **12 versiones Git sin igual timestamp Cloud y 12 versiones Cloud sin timestamp Git**. | **PARTIAL / P0 documental**. Coincide volumen, no identidad ni hashes; no asumir drift SQL ni ausencia de drift sin comparar contenido. |
| Histórico | 25 cotizaciones, 25 referencias documentales, 186 partidas; 113 partidas tienen cantidad+precio+importe; 25/25 `price_review=pending` y `commercial_status=unverified`. | PASS de persistencia; **BLOCKED para precios históricos certificados**. |
| Componentes extraídos | 109 componentes de costo en 25 cotizaciones; 93 secciones en 24; 25 extractos documentales para 25. | Fuente existente de conocimiento (no reimportar). Calidad pendiente de validación en HIST-01. |
| Catálogo R2 | 772 recursos, todos activos; 736 `technical_validation_status=preliminary` y 36 NULL; 2 tarifas, 1 approved y 1 rejected; 1 tarifa aprobada no vencida por fecha. | Fundamento existente, **insuficiente para costeo real general**. |
| R3 expediente | 9 oportunidades, 4 versiones de análisis en 2 oportunidades, 2 versiones económicas ambas simuladas; 7 adjuntos: 4 en `quarantined/pending`, 3 `released_unscanned/pending`. | El flujo parcial está persistido; no confundir modo piloto con procesamiento general seguro. |
| Extracción | Schema `romax_extract_private` con tablas/RPC; 2 `jobs`, 2 `runs`. Edge `romax-gmail-connection` activa v20 y QA activa (inventario); producción de Gmail figura `verify_jwt=false` (requiere revisar autorización propia del handler). | Fundación existente. No se verificó procesamiento end-to-end ni garantía antivirus. |
| RLS | Tablas principales de R1/R2/R3/QP tienen RLS habilitado; políticas de lectura presentes. Advisors muestran warnings de funciones `SECURITY DEFINER` invocables por authenticated; requieren cotejo de controles internos/roles, no presumir explotación. | **PARTIAL / evaluación focalizada**. |
| PR pendientes | #158 roadmap abierto; #154 diagnóstico Gmail draft; #152 cadena de QA documental; #150–#133 cadena de incrementos Gmail/SOL draft sobre ramas encadenadas; #119/#124/#125 R2 draft. | Alta deuda de higiene de PR. No hacer merge masivo: muchos PR usan bases distintas de main. |

### Interpretación crítica
- **«Activo» no es «técnicamente validado»** para los 772 recursos. Tampoco «línea con precio extraído» es una tarifa comercial vigente/aprobada.
- Documentación R2 anterior hablaba de **779 materiales**; Cloud muestra **772 registros**, diferencia de 7 que debe conciliarse con lote de importación, clasificación de documentos y alcance de la muestra, **sin asumir pérdida de registros**.
- La separación entre `commercial_quote_history` y `romax_opportunity_quote_versions` es correcta. Se deben enlazar como evidencia contextual, **no fusionar** los esquemas ni convertir el documento simulado UTP en costo histórico aprobado.
- El histórico de cotizaciones es recuperable para contexto/servicios, pero requiere etiquetar validez de precio, comparabilidad y evidencia antes de usarse en la estimación.

## 2. Conciliación de migraciones

**Método:** comparar timestamp numérico inicial de los 126 archivos `supabase/migrations/*.sql` en `productization/mvp` con `supabase_migrations.schema_migrations.version` en Cloud. Coinciden 114; 12 no coinciden, aunque muchos nombres de migración indican el mismo objetivo. No se compararon los cuerpos SQL ni checksums.

| Archivo Git (versión) | Versión registrada Cloud (mismo nombre funcional o similar) |
|---|---|
| `20261110205500_fm_external_client_followups.sql` | `20261110211450` |
| `20261110235345_fm_delegated_daily_trends.sql` | `20261111004204` |
| `20261118023000_romax_cost_catalog_insert_grant_fix.sql` | `20261118170646` |
| `20261118103000_romax_r3_r4a_review_hardening.sql` | `20261118170649` |
| `20261118181500_romax_r4a1_idempotent_analysis_save.sql` | `20261118181816` |
| `20261128220000_romax_r3_gmail_4e1_extraction.sql` | `20261128230410` |
| `20261128223000_romax_r3_gmail_4e3c_text_sources.sql` | `20261128230420` |
| `20261128224000_romax_r3_gmail_4e4ab_read_evidence.sql` | `20261128230429` |
| `20261128224733_romax_r3_gmail_4e4c_proposal_review.sql` | `20261128230437` |
| `20261203225745_romax_r3_gmail_review_optional_reason.sql` | `20261204234544` |
| `20261204000001_romax_quote_versions_pdf_review.sql` | `20261205014022` |
| `20261205005000_romax_manual_commercial_master.sql` | `20261205010509` |

**Acción sugerida BASE-00-FIX01** (read-only primero): producir mapa `repo_version → cloud_version → nombre → hash lógico SQL → orden/dependencias → equivalencia`; detectar si SQL ya aplicado difiere del SQL en Git. Solo después diseñar corrección explícita de historial de migraciones, sin renombrar ni reaplicar a ciegas. No ejecutar automatización que asuma 126/126=homologado.

## 3. Línea base Cloud verificable

| Métrica | Valor | Interpretación |
|---|---:|---|
| Histórico de propuestas | 25 | Todas con estado comercial no verificado |
| Documentos históricos | 25 / 25 propuestas | Referencia documental disponible (no se descargó) |
| Líneas históricas | 186 / 25 propuestas | 113 con cantidad/precio/importe completos, pero no aprobadas |
| Líneas `extracted_unverified` | 170 | Extraídas sin validación |
| Líneas `needs_review` | 16 | Requieren revisión |
| Extractos de origen | 25 | Cobertura de 25 cotizaciones |
| Secciones | 93 | Cobertura de 24 cotizaciones |
| Componentes de costo | 109 | Cobertura de las 25; no implica costos reales |
| Históricos con precio neto validado | 0 | Todas las cabeceras `price_review=pending` |
| Históricos con cliente enlazado | 20 | 5 todavía sin vínculo; no inferir contratante |
| Recursos del catálogo | 772 | 736 preliminares y 36 sin estado técnico |
| Tarifas registradas | 2 | Una aprobada, una rechazada; la aprobada no está vencida |
| Oportunidades ROMAX | 9 | Conteo actual de tabla |
| Análisis técnicos | 4 en 2 oportunidades | Historial independiente de cotizaciones |
| Versiones económicas | 2 | Ambas simuladas; ninguna aprobada |
| Adjuntos detectados en BD | 7 | 4 cuarentena pendiente, 3 liberados sin escaneo y pendientes |
| Trabajos / ejecuciones de extracción | 2 / 2 | Existencia de cola/runs; no se verificaron salidas aprobadas |

**Límite de interpretación:** todos son conteos observados, no inspección documental de cada PDF ni prueba del cálculo de tarifas vigentes por servicio. Históricos «enviados» no significan adjudicados/ejecutados.

## 4. Seguridad y calidad operativa

### Positivos
- RLS habilitado en las tablas principales de histórico, documentos, líneas, catálogo, tarifas, oportunidades, análisis y versiones económicas.
- El historial R1 se expone como lectura controlada; el motor QP-01 preserva snapshots y separa simulación/aprobación.
- Vercel Production READY alineada al SHA de la rama auditada.
- Los archivos antiguos permanecen referenciados, sin republicarse ni descargarse durante BASE-00.

### Alertas a revisar
1. **Funciones privilegiadas públicas:** advisor security `authenticated_security_definer_function_executable` clasifica `romax_review_quote` y `romax_save_quote_draft` entre funciones ejecutables por authenticated. Estas funciones requieren revisión del `auth.uid()`, membresía/organización, transiciones, search_path y revocación de ejecución a anon/PUBLIC. No concluir vulnerabilidad solo por el aviso.
2. **RLS habilitado sin políticas** en `romax_gmail_connections`, `romax_gmail_import_audit` y tablas privadas. Puede ser intencional para accesos exclusivamente de backend; verificar grants, service role, Data API y rutas de acceso, sin «arreglarlo» agregando políticas permisivas.
3. **Edge Gmail v20 `verify_jwt=false`**: confirmar que el handler valida de forma robusta credenciales y propietario; no basta el estado ACTIVE. La flag no equivale automáticamente a endpoint público explotable.
4. **RLS / rendimiento:** advisors indican reevaluación de funciones en políticas de `romax_opportunities` y `romax_opportunity_analyses`, y varios índices FK ausentes; priorizar cuando haya evidencia de latencia, no crear índices indiscriminadamente.
5. **Documentos piloto sin AV:** tres documentos aparecen `released_unscanned` y ninguno `clean`. Mantener las excepciones acotadas; no convertirlas en habilitación general. Antes de automatizar, diseñar control de acceso y aislamiento real para documentos no confiables.

Advisors tienen alertas generales de toda One Facility; **no son todas originadas en ROMAX**. Referencias de consulta: [Supabase Database Linter](https://supabase.com/docs/guides/database/database-linter) y [RLS sin políticas](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy).

## 5. Matriz de capacidades vs necesidad del roadmap

| Flujo | Ya existe / reutilizable | Brecha para GO-01 | Próxima acción |
|---|---|---|---|
| Gmail → solicitud | Conexión Edge, bandeja, confirmación, oportunidades y deduplicación documentada | Calidad de clasificación, trazabilidad final y portales Supplier/Ordon no validados | GMAIL-01 diagnóstico, no reescribir OAuth |
| Cliente/sede/contacto | Alta manual y vinculación en oportunidad | QA multiusuario y deduplicación semántica | CM-01 regresión |
| Adjuntos | Metadata, cuarentena, excepciones piloto, colas de extracción y runs | Procesamiento general seguro y evidencia usable en análisis IA | DOC-SEC |
| Histórico | Tablas, 25 cotizaciones, 186 líneas, extractos y búsqueda | Certificación de contenido/importe, estados y etiquetas de similitud | **HIST-01** |
| Materiales/costos | Catálogo 772, unidades, 2 tarifas, permisos R2 | 736 preliminares + 36 sin estado, precios vigentes por servicios, mano de obra/logística/margen | **ECO-01 / reconciliar R2** |
| Análisis técnico | Versiones y 7 partidas UTP, formularios | Evaluación contextual por familia, faltantes y visita con IA | TEC-01 |
| Cotización económica | QP-01 V1/V2 simuladas, cálculo, historial, PDF | Costo justificado/line-item breakdown; aprobación real aún no probada integralmente | ECO-01 + GO-01 |
| PDF/Emisión | Plantilla ROMAX, prueba dos páginas, historial | Excel equivalente, correlativo oficial, anexos, envío autorizado | DOC-01 |
| Retroalimentación | Decisiones humanas sobre extracción documentadas y R1 antecedentes | Biblioteca de correcciones con evidencia, jerarquía de confiabilidad | HIST-03 |
| Controles | RLS y PR CI | Homologar timestamps migración, auditar definer/Edge y limpiar PR encadenados | BASE-00-FIX |

## 6. Registro priorizado de brechas (backlog de auditoría)

| ID | Prioridad | Naturaleza | Dueño propuesto | Definición de cierre |
|---|---|---|---|---|
| B00-01 | **P0** | Homologación de 12 pares de versiones de migración | Arquitectura / DB | Mapa SQL/hash/dep y tratamiento aprobado, sin doble aplicación |
| B00-02 | **P0** | Precios/cabeceras históricas no verificadas y líneas sin revisión | Comercial + R1 | Muestreo y revisión con evidencia por documento |
| B00-03 | **P0** | Catálogo sin validación y escasa cobertura de tarifas | R2 / pricing | Conciliar 772 vs 779 y cobertura/estados, definir tarifa aprobada usable |
| B00-04 | **P0/P1** | Camino automático de documento no validado / escaneo pendiente | R3 / seguridad | Prueba cerrada de extracción, origen, hash, permisos y excepciones |
| B00-05 | **P1** | Riesgos de RPC SECURITY DEFINER/Edge JWT false | Seguridad Supabase | Revisión de código/permisos y tests negative-path por roles |
| B00-06 | **P1** | PR encadenados y abiertos en múltiples bases | GitHub / líder técnico | Matriz «integrado en productization/mvp» vs «solo experimental», archivar tras aprobar |
| B00-07 | **P1** | Parámetros de servicio y benchmark IA no estructurados | Experto técnico | 10 casos, primeros fluxómetro/mallas/techos, datos críticos por contexto |
| B00-08 | **P2** | Índices, performance RLS y reportes de consulta | DB | Medición de EXPLAIN/latencia antes de diseñar cambios |

## 7. Plan de ejecución recomendado desde BASE-00

**Paso 1 — BASE-00-FIX (sin impacto operativo):** comparar los doce pares de migración y evaluar funciones privilegiadas/Edge; clasificar PR drafts según su código ya presente en main. Un solo PR documental/correctivo por paquete autorizado.

**Paso 2 — HIST-01 / auditoría del contenido:** tomar los 25 históricos existentes, revisar indicadores de calidad (líneas, precio y tax, identidad comercial, estado), identificar diez casos representativos. No comenzar por importar más PDFs.

**Paso 3 — HIST-02 / modelo contextual:** fijar taxonomía mínima de tres servicios (fluxómetro, mallas, cubierta) y modelo `service_family`, parámetros técnicos necesarios, evidencia, reglas de similitud y tratamiento de antecedentes no adjudicados.

**Paso 4 — TEC-01 y ECO-01:** IA con contexto y búsqueda auditable, motor económico con fuentes validadas; sin inventar costos ni sobrerregular servicios repetitivos. Estos deben comenzar después del contrato de HIST-01 y reconciliación R2.

**Gate antes de GO-01:** 0 uso de costos no aprobados como tarifa vigente, 100% cálculos aritméticos correctos en casos QA, separación de simulaciones/real, roles multiempresa PASS, no envíos sin autorización y PDF/Excel coherentes.

## 8. Evidencias y método de auditoría

- GitHub: `productization/mvp` y lista de PR abiertos, archivos `supabase/migrations/`, componentes `src/components/provider/`, documentos R1/R2/R3/QP-01. No se analizaron todos los diffs de PR ni se recalcularon hashes de SQL en este lote.
- Supabase OneFacility: `information_schema`, `pg_policies`, `pg_proc`, migraciones Cloud, conteos de tablas y `get_advisors`; todo SELECT/read-only. No se descargaron historiales originales ni PII.
- Vercel: deployments Production READY y comparación del SHA.
- **No se ejecutaron pruebas de UI autenticada, E2E de cotización real, test de aislamiento de usuarios ni auditoría de seguridad adversarial.** Es una auditoría de continuidad y datos, no un pentest ni aceptación del negocio.
- El documento de roadmap [ROMAX_ROADMAP_INTEGRAL_FEEDBACK_HISTORICO_20261205.md](ROMAX_ROADMAP_INTEGRAL_FEEDBACK_HISTORICO_20261205.md) está propuesto en el **PR #158 aún abierto**. Registrar esta auditoría en PR independiente, no forzar merge del roadmap ni de PR antiguos.

## 9. Resultado formal y autorización requerida para siguientes fases

- **BASE00_READ_ONLY = PASS**, inventario y diagnóstico documentados.
- **MIGRATION_VERSION_ALIGNMENT = PARTIAL** (114/126).
- **HISTORY_READINESS_FOR_AI_PRICING = NO-GO** (25/25 cabeceras sin revisión financiera, 0 líneas aprobadas).
- **COST_CATALOG_READINESS = NO-GO** (772 recursos preliminares/sin estado, 1 rate aprobado).
- **GMAIL_DOCUMENT_AUTO_PIPELINE = PARTIAL** (infra existente, 7 adjuntos sin estado antivirus clean).
- **PRODUCTION_STATUS = READY**, SHA `9777e946...`; no se cambió infraestructura.
- **NEXT = BASE-00-FIX (solo diagnóstico de equivalencia) + HIST-01 (certificar histórico)**. No autorizar importación masiva, correcciones de RLS, limpieza de PR, nuevas migraciones ni despliegue automáticamente a partir de este resultado.
