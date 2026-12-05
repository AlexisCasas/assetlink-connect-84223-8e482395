# R3-GMAIL.4E-QA-REAL.1 — piloto documental

Estado: **BLOCKED / NO-GO para documentos reales**. Este incremento prepara una protección de servidor y una presentación honesta del estado de validación; no despliega un motor real ni afirma que exista escaneo antimalware. Depende del PR #150 y de la cadena abierta desde #132.

## Cierre anterior

El propietario confirmó de forma general que las pruebas manuales realizadas en la interfaz del PR #150 fueron satisfactorias. No se recibieron resultados individuales para cada escenario: no se asigna PASS individual. HEAD 7aab5b40952a92ffd398c1d366af15193b864218, [Actions 47225717130](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/47225717130) 4/4 PASS. Cloud tiene las migraciones 4E.1–4E.4C con versiones homologadas por contenido; la migración de observaciones opcionales aún no se aplicó. Las decisiones sintéticas siguen siendo una aceptada, una corregida, una rechazada y una pendiente en generación completa y otra pendiente en generación parcial. Preview de #150 READY en ese HEAD.

## Auditoría

El worker y broker de 4E.2 son pruebas aisladas de CI: únicamente fixtures, sin adaptador de red de Supabase ni servicio instalado. Los lectores de XLSX/PDF/DOCX/TXT son subconjuntos conservadores, probados con fixtures; no implican compatibilidad ni seguridad demostrada con documentos de clientes. La cuarentena privada conserva hash, tamaño y procedencia; no existe veredicto antimalware conectado. El contrato 4E.1 admite fuentes con escaneo pendiente, por lo que jamás debe conectarse directamente a un worker real. Hay jobs/generaciones, claims con lease, reintentos limitados, idempotencia, resultados, evidencia literal, revisión y aislamiento por organización; falta una integración real verificada que gestione operaciones de fondo, revocaciones, recuperación y auditoría de intentos. Vercel aloja la interfaz, pero no se identificó un host aislado aprovisionado ni una integración antimalware verificada. No se procesaron documentos reales.

## Decisiones REAL-D01 a REAL-D10

- D01: lanzamiento exclusivamente manual y por propietario autorizado; sin procesamiento automático.
- D02: selección explícita de un documento y ámbito organizacional validado en servidor.
- D03: sin escáner y veredicto confiable vinculados al hash y versión, bloquear.
- D04: servicio antimalware indisponible, detección o resultado desconocido implica bloqueo.
- D05: validación profunda y límites de recursos deben aprobarse antes del parser.
- D06: worker aislado dedicado, imagen inmutable verificada, sin credenciales ni red innecesaria; aún no instalado.
- D07: jobs con lease limitado, idempotencia y recuperación auditada; completar integración antes de activar.
- D08: preservar original y evidencia; ninguna modificación automática del análisis o cotización.
- D09: flag de interfaz no concede autorización; la nueva operación del servidor rechaza incluso al propietario hasta nuevo cambio revisado.
- D10: desactivar cerrando la operación en servidor; el presente guardado ya está cerrado. Rollback de la migración pendiente: revocar acceso y retirar únicamente las dos funciones nuevas mediante otra migración, sin tocar datos ni migraciones históricas.

## Alcance y pendientes

La consulta de Gmail, solo lectura, abarcó 02/12 00:00 a 04/12 00:00 hora Lima, con adjuntos y exclusión de spam, papelera y promociones. Hay 61 resultados brutos; incluyen respuestas, visitas y comunicaciones administrativas, por lo que no son 61 solicitudes elegibles. Se requiere clasificación comercial y selección manual por el propietario; no se guardan en GitHub cuerpos, identificadores ni nombres reales. No hubo importación masiva, descarga ni análisis de archivos reales.

La UI muestra pendiente/bloqueado/no compatible y no presenta ningún documento como aprobado basándose solo en metadatos. El inicio por RPC se niega por defecto tras comprobar identidad, pertenencia de propietario y alcance. El antiguo enqueue de servicio sigue siendo un contrato de infraestructura y **no** es una autorización para conectar un broker real. Faltan scanner y validación profunda, infraestructura de ejecución aislada, allowlist ROMAX en servidor, selección individual, transporte autenticado, recuperación completa, pruebas REAL04–REAL18 y QA visual del propietario. No declarar PASS_READY_FOR_MANUAL_QA.

No se ha aplicado ninguna migración de este PR a Cloud; requiere CI, homologación, respaldo y recuperación. No se cambió CORS ni el origen de Gmail QA. Una nueva rama Preview requiere configuración de variable por rama y CORS verificado; el alias previo de #150 no debe modificarse. No se activa procesamiento real en producción.


La rama de este PR tiene variables Preview propias para la función Gmail QA y la revisión de extracción. La función Gmail QA conserva su CORS previo, limitado al origen estable del PR #150; por tanto, Gmail desde el nuevo origen no se considera verificado ni habilitado. No se modificó el CORS ni se cambió el alias estable anterior.


## Integración antimalware en evaluación

Se introduce un cliente para ClamAV por socket Unix privado, con comprobación de identidad del proceso, hash, límites y antigüedad de firmas. La prueba integrada usa ClamAV real con firmas oficiales antes de ejecutar el lector TXT aislado. Acepta únicamente hashes de fixtures, carece de adaptadores Cloud y verifica EICAR, indisponibilidad y contenido corrupto. No constituye activación del piloto ni validación operativa para documentos reales.


## Integración sintética de cola y cuarentena

Se añade un coordinador de pruebas sin adaptadores Cloud ni credenciales. Valida scope, lease, perfil, ruta exacta de cuarentena, tamaño y hash antes de consultar bytes sintéticos; ejecuta ClamAV y el lector aislado antes de cerrar con el mismo lease. Ante caída del escáner retorna reintento sin resultados; ante una respuesta final incierta reenvía la misma operación solo cuando el cierre es terminal e idempotente. El reenvío de retry se habilita únicamente después de incorporar los recibos transaccionales descritos más abajo. Las pruebas usan puertos sintéticos de cola/Storage junto con ClamAV y contenedores reales en CI; no demuestran integración Supabase operativa. Sigue prohibido conectar este coordinador a Cloud o documentos reales.


## Autorización preparada, sin activación

La migración aún no aplicada en Cloud añade una lista privada de organización y propietario, inicialmente vacía y sin acceso directo por roles de aplicación. La operación verifica membresía de propietario activo, habilitación y caducidad, y finalmente permanece cerrada incluso para un propietario autorizado. Las pruebas sintéticas cubren usuario ausente, habilitación desactivada y vencida, acceso directo denegado y aislamiento organizacional. El contrato antiguo de servicio no consulta esta lista, por lo que no debe conectarse a un worker real hasta integrar una barrera única y realizar pruebas de seguridad.


## Recuperación idempotente de reintentos (en revisión)

La migración no aplicada incorpora recibos inmutables de reintento vinculados a trabajo, lease y hash del resultado. En la misma transacción se registra el recibo y se vuelve a encolar; una repetición exacta devuelve la respuesta original sin volver a modificar la cola, incluso después de un nuevo claim. Un contenido diferente para el mismo lease se rechaza. Las pruebas pgTAP y del coordinador sintético deben pasar en CI; la ejecución real, el despliegue y la recuperación de procesos siguen deshabilitados.


## Adaptador de transporte exclusivo de CI

Una prueba usa el Storage y la cola reales de una instancia Supabase efímera en GitHub Actions con bytes sintéticos y credencial efímera de esa instancia. El adaptador rechaza cualquier origen distinto de 127.0.0.1; no es un cliente autorizado para Cloud ni habilita el piloto. Verifica la ruta de cuarentena, hash, claim, reintento y repetición exacta. Deben pasar CI y una revisión separada antes de diseñar credenciales restringidas y un adaptador operativo.


## Cadena integrada en entorno desechable

Actions crea una instancia Supabase efímera, carga únicamente un TXT sintético y ejecuta la cola, lectura de cuarentena, ClamAV real, contenedor aislado y persistencia de evidencia. El adaptador sigue restringido a 127.0.0.1; su credencial es exclusiva de CI. Esta prueba no habilita ni autoriza Cloud, no demuestra la seguridad de una credencial operativa y no sustituye una revisión de despliegue o de recuperación del host real.


### Origen separado para el Preview del piloto

El endpoint propuesto para PR #152 permanece sin desplegar y falla cerrado: solo responde al preflight del origen exacto y rechaza todas las acciones. No accede a Gmail, Storage ni service-role. Gmail QA aún no está operativo desde este origen; el PR anterior y producción no se modificaron. Ver [decisión serverless](./ROMAX_R3_GMAIL_4E_QA_REAL_1C_SERVERLESS.md).


## Corte 2026-12-04 — publicación segura y piloto real (auditoría de controles)

**Separación de entregables:** (A) publicación segura de capacidades ya aprobadas en `productization/mvp` y (B) piloto documental real exclusivamente en Preview, con activación individual y fail-closed. La aprobación del propietario para avanzar en ambos frentes **no sustituye** los controles técnicos de liberación.

**Verificación real (conectores GitHub, Vercel y Supabase, solo lectura):**

- Producción `https://one-facility.vercel.app`: deployment `dpl_5yPrNT5eZ6iG42XwJh2qsyfMKRDr`, READY, rama `productization/mvp`, SHA `9117364a087871e3d84b2b21ca070d3f8effff47`.
- GitHub: PR #132–#150 y #152 OPEN/DRAFT con bases sucesivas; #151 MERGED. La cadena no está aprobada para fusionarse en bloque. #152 depende directamente de #150. No promover Preview directamente a Production ni mezclar variables Gmail QA con Production.
- Supabase Cloud `hplchnsseylngjopgbtl`: versiones canónicas de extracción 4E1/4E3C/4E4AB/4E4C registradas. Las migraciones posteriores de observación opcional (#150) y del piloto (#152) no figuran en la lista. Lectura SQL confirma que la función privada `review_human` existe pero que `romax_extract_private.pilot_approvals` y `romax_extract_private.scan_attestations` no existen. No se ejecutó DDL ni se alteraron decisiones QA.
- Supabase security advisors consultados, con avisos INFO `rls_enabled_no_policy` en tablas privadas; evaluar según acceso por RPC/servicio antes de tratar como incidentes. La verificación de respaldo **restaurable** sigue pendiente.
- Imagen VCR: el último `verify-vcr-oidc` falló HTTP 400 `Not authorized` incluso con ID de política explícito. No hay digest registrado verificado ni Sandbox con ClamAV/PDF funcional. El pilot real permanece NO-GO.

**Gate A: publicación segura**: auditar acumulación de PR #132–#150 y variantes de permisos/rutas; resolver gates de merge en orden, aplicar únicamente migraciones verificadas con respaldo y restauración comprobada, ejecutar CI y smoke test de Gmail, clientes, oportunidades, análisis técnico y catálogo. Staging o preview con variables Production y sin asignación de dominio antes de promover. Rechazar cualquier liberación que habilite descarga sin escaneo o procesamiento masivo involuntario. Conservar mecanismo de rollback y documentar commit/URL activos.

**Gate B: piloto real**: resolver política VCR por soporte oficial o ruta de build documentada, publicar imagen verificada fijada por digest dentro del tope aprobado, probar en Sandbox ClamAV + firmas + EICAR + cuatro lectores con egress restringido, preparar permisos mínimos y emisor de constancias ligado a lease/hash/tamaño, verificar cola/Storage Cloud y reintentos, homologar migraciones y respaldo, ejecutar prueba sintética E2E en infraestructura operativa, habilitar solo propietario/organización/selección individual y preparar Preview Gmail con CORS exacto. Solo entonces `PASS_READY_FOR_MANUAL_QA`. El propietario realiza el QA funcional con documentos comerciales.

**Resultado de este corte:** AUDIT=PASS; RELEASE_A=BLOCKED por cadena de PR aún draft/no integrada y controles Cloud; PILOT_B=BLOCKED por infraestructura operativa y migraciones. No se realizaron merges, migraciones, publicación VCR ni despliegue productivo. Mantener motor documental desactivado.
