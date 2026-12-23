# ROMAX — primera lectura controlada en producción (diseño, plan y revisión)

> **Actualización 2026-12-22:** la sección 3 describe el estado del 21. Las siete migraciones y la de origen de partidas ya figuran aplicadas en Cloud. El estado vigente y los pasos del ensayo están en `ROMAX_ADJUNTOS_ENSAYO_FICTICIO.md`. Las credenciales de la sección 4 también cambiaron: los servicios no usan accesos a la base, solo tres usuarios de Auth (`ROMAX_ADJUNTOS_PROCESOS.md`).

Fecha: 2026-12-21. **Solo repositorio.** No se aplicó ninguna migración en Cloud, no se contrató nada, no se procesó ningún documento real y no se tocaron Gmail, cron, piloto ni datos.

## 1. El control: un documento, una organización, una ventana

Migración candidata `20261221170000_romax_document_authorization` (con reversión en `supabase/rollback/`):

- **Compuerta cerrada de fábrica.** Una fila `document_gate` se crea con la migración. Mientras exista, no se puede encolar, tomar ni publicar una lectura sin una *autorización*; el interruptor por organización (`reading_switch`) ya no basta.
- **Autorización** = organización + adjunto + huella SHA-256 de los bytes + vencimiento (máximo 72 h) + referencia + presupuesto de lecturas (1 a 3: una lectura y como mucho dos reintentos técnicos). **Solo una abierta a la vez.** Se escribe como propietario del proyecto en SQL; ningún rol de la aplicación puede leerla ni escribirla.
- **Tres puntos de control en las tablas, no en el código:** al crear el trabajo, al tomarlo y al guardar propuestas. Revocar o vencer la autorización detiene un trabajo ya encolado.
- **Historial inmutable:** solo se puede revocar, una vez; no se borra ni se cambia la huella.
- **Botón de parada** `romax_extract_private.stop_reading('motivo')`: revoca la autorización abierta y apaga todos los interruptores. Solo el propietario (ningún rol de la aplicación).
- **En los servicios** (`service_config.py`): producción solo se acepta con `ROMAX_ENVIRONMENT=controlled` y cinco datos a la vez: proyecto de producción, organización, adjunto, fin de ventana (≤ 72 h) y **una sola** huella en la lista. El escáner y el lector se niegan a abrir cualquier otro trabajo aunque esté en la cola, y avisan una vez (`job_out_of_scope`). El modo de pruebas sigue negándose a producción.
- **Se conservan:** constancia de escaneo vigente (48 h) para tomar y guardar, lector sin red y de 256 MB, revisión humana de cada propuesta, permisos de propietario, lista de huellas, reintentos acotados (6 fallos y se aparca), límite de concurrencia, y el tope de gasto del proveedor (decisión pendiente).
- **Apagada por defecto y detenible:** sin fila en `reading_switch`, sin autorización y con los servicios parados no ocurre nada. Se detiene con `stop_reading`, parando los servicios y revocando sus credenciales.

## 2. Pruebas (solo datos sintéticos)

| Prueba | Qué cubre |
|---|---|
| `supabase/tests/romax_document_authorization.test.sql` (pgTAP, 25 comprobaciones) | sin autorización, otro documento de la misma organización, otra organización, miembro que no es propietario, segunda autorización simultánea, documento permitido, revocación que frena toma y publicación (volver a pedir solo encuentra el trabajo en cola), vencida, ventana > 72 h, presupuesto de reintentos (uno permitido, otro negado), historial inmutable, botón de parada, sin acceso de los roles de la aplicación |
| `workers/romax-extraction/test_services.py` (25 pruebas, `ControlledRun`) | configuración controlada completa o rechazada (cada dato faltante, ventana vencida o larga, proyecto de pruebas, identificadores inválidos, claves de administrador, 0 o 2 huellas), el límite por organización/documento/vencimiento, el despachador no abre trabajos ajenos y avisa una vez, el escáner rechaza antes de tocar la base |
| `scripts/qa/romax_attachment_rollback.sh` (CI) | la reversión de la compuerta con guarda de historial, y reaplicación de las siete migraciones |
| escenarios previos (`joint`, `services`, pgTAP de constancias y solicitudes) | siguen pasando; se adaptaron a desactivar la compuerta porque son anteriores a ella |

| `scripts/qa/romax_attachment_services_e2e.py`, escenario `gated` (CI, trabajo `services`, **con la compuerta activa, ClamAV real, lector en contenedor aislado y datos sintéticos**) | (1) nada se acepta sin autorización; (2) con el documento autorizado: otro documento de la misma organización, un documento de otra organización y el propietario de la otra organización son rechazados (cero trabajos creados) y el documento permitido se escanea y se lee hasta «hecho» con constancia limpia; (3) una autorización con la huella de otros bytes se rechaza; (4) una autorización que vence entre pedir y leer deja el trabajo sin tocar (nada guardado) y luego se cancela; (5) `stop_reading` revoca 1 autorización y apaga todos los interruptores, y con los interruptores encendidos de nuevo la revocación sola sigue bloqueando; (6) con el antivirus detenido (SIGSTOP) no se certifica ni se lee nada (`scanner_unavailable`) y al reanudarlo el trabajo termina; un archivo ya condenado (EICAR) sigue rechazado aunque tenga autorización |

Resultado: CI 32/32 en verde en el commit `e9c56c5`. Hallazgo de la prueba: cuando una autorización vence o se revoca **con un trabajo ya en cola**, el escáner puede alcanzar a certificar los bytes (constancia «limpia») antes de que la compuerta rechace la toma del trabajo; no se lee ni se guarda nada. Es aceptable (escanear no expone contenido), pero queda anotado para el revisor.

Limitaciones que **no** cubre CI: (a) el modo `controlled` exige la URL del proyecto de producción, así que se probó por separado (pruebas de unidad y pgTAP), no de extremo a extremo contra producción; esa prueba extremo a extremo es precisamente la etapa A de la sección 4; (b) la reversión se probó solo en una base local desechable; (c) los contenedores corrieron en el entorno de CI, no en el servidor definitivo.

## 3. Estado verificado hoy en producción (solo lectura)

- Las seis migraciones de adjuntos y esta séptima **no están aplicadas**; sí están las dos de conflicto 40001 y la de decisiones de precio.
- Los roles `romax_scanner`, `romax_worker`, `romax_reader`, `romax_scan_api`, `romax_work_api` **no existen**. `pgcrypto` existe.
- `romax_extract_private.jobs` y `runs` tienen **2 filas** cada una (terminadas; las nuevas reglas solo actúan sobre trabajos que pasan a «en curso» o publican).

## 4. Plan exacto para producción (no ejecutar sin autorización expresa)

Decisión vigente: se trabaja en producción; **no** se crea ni contrata un proyecto de pruebas aparte. Por eso el ensayo se hace en dos etapas, cada una con su propia autorización escrita.

**Etapa 0 — Preparación (nada cambia en producción)**
1. Revisión independiente de seguridad terminada y sus hallazgos resueltos (sección 7).
2. Servidor elegido y configurado, con tope de gasto, responsable y destino de alertas definidos (secciones 5 y 6).
3. **Copia de seguridad.** No hay una completa verificada. Hay que comprobar en el panel de Supabase qué respaldo ofrece el plan (no verificado aquí) y, como mínimo, exportar antes las tablas `romax_extract_private.*` (2 trabajos y 2 ejecuciones) y la lista de migraciones aplicadas. Las migraciones **solo crean** objetos nuevos y no tocan filas existentes.
4. Gmail, cron y piloto quedan como están; el botón de la interfaz sigue sin variable de entorno.

**Migraciones** (una por una, **sin `supabase db push`**, con el método que apruebe el responsable —p. ej. pegar cada archivo revisado en el editor SQL del panel— y comprobación después de cada una)
| # | Archivo | Qué crea | Comprobación posterior |
|---|---|---|---|
| 1 | `20261218180000_romax_scan_receipts` | esquema `romax_scan_private`, constancias, revocaciones, compuertas de toma/publicación | tabla existe; sin filas; `reading_switch` vacío |
| 2 | `20261218190000_romax_scan_route` | ruta de escaneo | función existe |
| 3 | `20261218200000_romax_read_requests` | solicitud de lectura y cola | función `romax_extract_request_read` existe |
| 4 | `20261218210000_romax_worker_identity` | identidad del trabajador | roles `romax_scanner`, `romax_worker` |
| 5 | `20261218220000_romax_reader_access` | acceso del lector | rol `romax_reader` |
| 6 | `20261218230000_romax_api_identities` | identidades de API | roles `romax_scan_api`, `romax_work_api` |
| 7 | `20261221170000_romax_document_authorization` | compuerta de un documento, `stop_reading` | `document_gate` con una fila; `document_authorizations` vacía |
Después de cada una: lista de migraciones aplicadas, existencia de los objetos y `reading_switch` sin filas habilitadas (lectura apagada). Si una falla: detenerse; no continuar con la siguiente.

**Configuración y credenciales** (todo fuera del repositorio, nunca en el chat)
- Marca del proyecto `romax_runtime_private.test_marker` con la referencia de producción: acto deliberado, parte de la autorización.
- Cinco roles de base de datos con contraseña propia, más los usuarios de Auth de las dos APIs; secreto de firma de constancias; claves guardadas en el gestor de secretos del servidor.
- Variables del modo controlado: `ROMAX_ENVIRONMENT=controlled`, `ROMAX_CONTROLLED_PROJECT_REF`, `ROMAX_CONTROLLED_ORGANIZATION`, `ROMAX_CONTROLLED_ATTACHMENT`, `ROMAX_CONTROLLED_UNTIL_EPOCH` (máximo 72 h) y un archivo con **una sola** huella. Los servicios rechazan el arranque si falta o sobra algo.

**Etapa A — Archivo ficticio en producción** (autorización propia)
1. Crear una oportunidad y un adjunto **sintéticos**, marcados como prueba, en una organización de prueba (no la de ROMAX), con un archivo ficticio sin datos de clientes.
2. Con la compuerta cerrada: pedir la lectura debe ser rechazado.
3. Insertar la autorización del archivo ficticio (≤ 72 h), activar el interruptor solo de esa organización, arrancar los servicios en modo controlado y hacer **una** lectura. Comprobar: constancia limpia, trabajo «hecho», propuesta revisada a mano.
4. Probar en producción los mismos rechazos que en CI: otro documento, otra organización, autorización vencida, `stop_reading`.
5. Cerrar: `stop_reading`, parar servicios, revisar costo y registros. Resultado escrito antes de pasar a la etapa B.

**Etapa B — Documento real** (autorización **distinta**, posterior a la etapa A y a la revisión)
1. ROMAX y el cliente autorizan por escrito ese documento (organización, adjunto, huella, ventana).
2. Una nueva autorización y nueva configuración controlada para ese único documento; la de la etapa A queda revocada.
3. Una lectura; revisión humana; **no** se guarda en cotizaciones sin revisión.
4. Cerrar igual que en A.

**Detener (en este orden, en cualquier etapa)**
1. `SELECT romax_extract_private.stop_reading('motivo')` (revoca autorizaciones y apaga todos los interruptores).
2. Parar los servicios y revocar las credenciales.
3. Quitar la variable del botón.
4. Si hay que deshacer las migraciones: `ROMAX_ADJUNTOS_REVERSION.md` (la reversión no se probó en Cloud; hacerlo solo con orden expresa y copia previa).

**Qué no se puede revertir**
- Constancias de escaneo, detecciones y revocaciones (registro de solo anexar): se conservan o se pierde el bloqueo permanente de un archivo infectado.
- Historial de autorizaciones (guardia explícita para borrarlo).
- Propuestas ya publicadas, trabajos y ejecuciones; los datos sintéticos de la etapa A quedan como registros de prueba.
- Copias del documento en Storage (retención sin definir) y todo lo que un proveedor externo ya haya recibido.
- Roles y usuarios de Auth creados a mano; la extensión `pgcrypto`.

## 5. Servidor mínimo y configuración

Requisitos: ≥ 4 GB de memoria (ClamAV), Linux, usuarios separados para escáner, lector y antivirus, lector sin red y de 256 MB, solo salida HTTPS hacia el API del proyecto, sin puertos de entrada salvo administración por clave, actualizaciones automáticas de firmas, y variables de la sección 1.

| Opción | Cifra | Disponibilidad | Estado |
|---|---|---|---|
| Vercel Sandbox (Pro) | CPU activa 0,128 USD/h; memoria 0,0212 USD/GB-h; 0,60 USD/millón de creaciones; crédito 20 USD/mes | página de precios vigente al 2026-12-21 | **verificado**; falta comprobar que los lectores en contenedor funcionen dentro |
| Hetzner Cloud, 4 vCPU/8 GB | la página oficial lista 8,99 €/mes (CX33, sin IVA) y 30,49–35,99 €/mes (CPX32); el IPv4 se cita en 0,50 €/mes | **todos los modelos aparecen «no disponibles»** hoy; un reajuste de precios entró en vigor el 15-06-2026 y las fuentes difieren | **no confiable**: no usar una cifra hasta poder pedir el servidor |
| Cloud Run Jobs | no vuelto a verificar | — | **sin verificar** |

**Qué genera cargos:** crear un servidor (por hora, aunque esté apagado, hasta borrarlo), su IPv4, copias o instantáneas, tráfico saliente excedente, el crédito/consumo de un sandbox, y un proyecto de pruebas de Supabase si el plan lo cobra (no verificado). **No genera cargos:** el código, las migraciones en CI y esta documentación.

## 6. Qué decide ROMAX / el responsable (faltan para ejecutar)

1. Proveedor, región y tope mensual; quién opera y recibe las alertas (hoy salen al registro del servicio).
2. Confirmado: no hay proyecto de pruebas aparte; el ensayo es la etapa A en producción con un archivo ficticio (requiere su propia autorización).
3. El documento concreto: organización, adjunto, huella y fecha de ventana; autorización escrita de ROMAX y del cliente.
4. Plazo de conservación y borrado de copias; descarga sin escanear: apagar o aceptar.
5. Si el contenido puede salir hacia un proveedor de IA (hoy: no).
6. Respaldo: qué ofrece el plan de Supabase y quién lo verifica.
7. Revisor de seguridad (sección 7).
8. Orden expresa para aplicar migraciones, crear credenciales y activar el botón.
9. Tarifas: ninguna aprobada utilizable en soles; la mayoría vencidas. No bloquea la lectura, sí la cotización final.

## 7. Revisión de seguridad con otra persona

**Sí es posible y es necesaria**: el diseño y el código los escribió una sola persona (con asistencia de IA), así que la revisión debe hacerla alguien distinto, idealmente con experiencia en PostgreSQL/Supabase y en aislamiento de procesos. Lo hace en GitHub sobre el PR #229 sin acceso a datos reales.

A revisar antes de procesar el documento real:
1. Las migraciones: privilegios de `SECURITY DEFINER`, `search_path`, que ningún rol de aplicación llegue a las tablas privadas, y que la compuerta no se pueda saltar (¿otra vía que inserte en `jobs` o `runs`?).
2. Constancias: firma, orden de campos, caducidad de 48 h, revocaciones.
3. Los servicios: que el modo controlado no se pueda activar por accidente, el manejo de secretos, el socket, los usuarios del sistema.
4. El lector aislado: sin red, límites de memoria/tiempo, bombas de descompresión, formatos.
5. El servidor real: firewall, actualizaciones, quién tiene acceso, registros sin contenido.
6. Reversión: ensayarla en un proyecto de pruebas, no solo en la base local.
7. Que ni el chat, ni el repositorio, ni los registros contengan credenciales ni datos del cliente.
Resultado esperado: una lista firmada de hallazgos con su resolución. Un CI en verde no sustituye esta revisión.

### Paquete para quien revise

- **Cambios exactos**: el diff del PR #229 (`productization/mvp`): siete migraciones en `supabase/migrations/` (la séptima es `20261221170000`), sus reversiones en `supabase/rollback/`, pruebas en `supabase/tests/` y `scripts/qa/`, servicios en `workers/romax-extraction/` (`service_config.py`, `scanner_service.py`, `worker_service.py`), flujos en `.github/workflows/` y documentos en `docs/`.
- **Controles a verificar**: (1) cada vía que inserta en `jobs`/`runs` pasa por `require_authorization()`; (2) `stop_reading` solo lo ejecuta el propietario y deja todo apagado; (3) un archivo infectado queda bloqueado por huella aunque se autorice; (4) el modo controlado rechaza proyecto de pruebas, ventanas > 72 h, 0 o 2 huellas y claves de administrador; (5) lector sin red, 256 MB, usuarios del sistema separados; (6) ningún registro contiene contenido de documentos ni secretos.
- **Riesgos pendientes**: una autorización vencida pero no revocada ocupa el único espacio de «abierta» hasta revocarla; el escáner puede certificar bytes antes del rechazo de la compuerta; las alertas solo salen al registro del servicio; la reversión y el modo controlado no se probaron de extremo a extremo en la nube; precios y disponibilidad de Hetzner y Cloud Run sin verificar; sin copia de seguridad completa verificada; el servidor definitivo no existe aún.
