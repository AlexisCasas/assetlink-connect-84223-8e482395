# ROMAX — primera lectura controlada en producción (diseño, plan y revisión)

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

Limitación: no se probó una lectura completa **con** la compuerta activa a través de los contenedores reales; la compuerta y el límite de los servicios se probaron por separado. Eso es parte del ensayo previo en un proyecto de pruebas (sección 4, paso 3).

## 3. Estado verificado hoy en producción (solo lectura)

- Las seis migraciones de adjuntos y esta séptima **no están aplicadas**; sí están las dos de conflicto 40001 y la de decisiones de precio.
- Los roles `romax_scanner`, `romax_worker`, `romax_reader`, `romax_scan_api`, `romax_work_api` **no existen**. `pgcrypto` existe.
- `romax_extract_private.jobs` y `runs` tienen **2 filas** cada una (terminadas; las nuevas reglas solo actúan sobre trabajos que pasan a «en curso» o publican).

## 4. Plan exacto para producción (no ejecutar sin autorización expresa)

**Antes**
1. Decidir en el proyecto: proveedor, tope de gasto, responsable, revisor de seguridad (sección 7) y el documento concreto (organización, adjunto, huella).
2. **Copia de seguridad.** No hay una completa verificada. Hay que comprobar en el panel de Supabase qué respaldo ofrece el plan (no verificado aquí) y, como mínimo, exportar antes las tablas `romax_extract_private.*` (2 trabajos y 2 ejecuciones) y la lista de migraciones aplicadas. Las migraciones **solo crean** objetos nuevos y añaden reglas a trabajos/ejecuciones; no modifican ni borran datos existentes.
3. **Ensayo previo en un proyecto de pruebas aparte**, con el servidor real, EICAR, firmas vencidas, reinicios y la compuerta activa. Sin este ensayo no se pasa a producción.
4. Dejar Gmail, cron y piloto como están; confirmar que el botón de la interfaz sigue sin variable de entorno.

**Aplicar** (una por una, en este orden, con comprobación después de cada una)
1. `20261218180000` → `…190000` → `…200000` → `…210000` → `…220000` → `…230000` → `20261221170000`. Tras cada una: lista de migraciones, existencia de los objetos y `reading_switch` vacío (lectura apagada).
2. Cargar la marca del proyecto (`romax_runtime_private.test_marker`) con la referencia de producción: es un acto deliberado, parte de la autorización expresa.
3. Crear los usuarios de Auth y credenciales de los cinco roles fuera del repositorio. Nunca en el chat ni en archivos.

**Probar**
1. Con la compuerta cerrada: pedir una lectura debe ser rechazado.
2. Insertar la autorización (SQL del propietario; huella tomada de `download_attempts`), activar `reading_switch` solo de esa organización y la variable del botón solo para el propietario.
3. Una lectura; revisar la propuesta a mano; **no** guardar en cotizaciones sin revisión.

**Detener (en este orden)**
1. `SELECT romax_extract_private.stop_reading('motivo')`.
2. Parar los servicios y revocar las credenciales.
3. Quitar la variable del botón.
4. Si hay que deshacer las migraciones: `ROMAX_ADJUNTOS_REVERSION.md` (la reversión no se probó en Cloud).

**Qué no se puede revertir**
- Constancias de escaneo, detecciones y revocaciones (registro de solo anexar): se conservan o se pierde el bloqueo permanente de un archivo infectado.
- Historial de autorizaciones (guardia explícita para borrarlo).
- Propuestas ya publicadas, trabajos y ejecuciones.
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
2. Autorizar un proyecto de pruebas aparte para el ensayo (puede generar costo).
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
