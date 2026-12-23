# Adjuntos ROMAX — tres procesos separados

Candidato de repositorio. Nada instalado. Apagado por defecto y solo para archivos sintéticos en un entorno de pruebas.

## Quién tiene qué

| | Escáner (`scanner_service.py`) | Lectura (`worker_service.py`) | Lanzador (`box_service.py`) |
|---|---|---|---|
| Hace | comprueba bytes, escanea y registra la constancia | toma trabajos, descarga y guarda | arranca el contenedor lector y lo borra |
| Usuario de Linux | `romax-scan` | `romax-work` | `romax-box` |
| Grupos | `romax-av`, `romax-link` | `romax-link` | `romax-link`, `docker` |
| Identidad en la API | usuario con rol `romax_scan_api` | usuario con rol `romax_work_api` | ninguna |
| Storage | ninguno | usuario con rol `romax_reader` | ninguno |
| ClamAV | sí (`clamd` corre como `clamav`) | no | no |

La lectura habla con los otros dos por sockets locales, y cada uno comprueba qué usuario se conecta. El escáner consulta con su propio acceso qué bytes deben ser y registra él mismo la constancia. El lanzador recibe un tipo de archivo y bytes, ejecuta un comando fijo y devuelve la salida sin interpretarla.

## Acceso al archivo

La lectura ya no usa la clave de servicio. Inicia sesión con la clave pública y un usuario propio cuyo rol en la base es `romax_reader`. Ese rol no pertenece a `anon` ni a `authenticated` y solo puede descargar:

- el archivo de un trabajo en cola abierto con `romax_read_open` (60 segundos, máximo dos a la vez, se cierra al terminar el intento), o
- el archivo de un trabajo en curso mientras su concesión (120 segundos) siga viva.

Con el interruptor de la organización apagado o el trabajo terminado no descarga nada.

## Cómo se ejecuta

Cada proceso es un servicio con su usuario y su archivo de entorno (root, modo 600, cargado por el supervisor):

    python3 box_service.py        # romax-box
    python3 scanner_service.py    # romax-scan
    python3 worker_service.py     # romax-work

Todos: `ROMAX_ATTACHMENTS_ENABLED=true`.

Escáner y lectura: `ROMAX_ENVIRONMENT=test`, `ROMAX_TEST_PROJECT_REF`, `ROMAX_API_URL`, `ROMAX_API_ANON_KEY`, `ROMAX_ALLOWED_HASHES_FILE`, `ROMAX_SCANNER_SOCKET`. Ningún ajuste de base de datos: si hay uno, no arrancan.

Escáner: `ROMAX_SCANNER_EMAIL`, `ROMAX_SCANNER_PASSWORD`, `ROMAX_CLAMD_SOCKET`, `ROMAX_CLAMD_UID`, `ROMAX_CLAMD_GID`, `ROMAX_WORKER_UID`, `ROMAX_SCANNER_SIGNING_KEY`.

Lectura: `ROMAX_WORKER_EMAIL`, `ROMAX_WORKER_PASSWORD`, `ROMAX_READER_EMAIL`, `ROMAX_READER_PASSWORD`, `ROMAX_SCANNER_UID`, `ROMAX_BOX_SOCKET`, `ROMAX_BOX_UID`.

Lanzador: `ROMAX_BOX_SOCKET`, `ROMAX_WORKER_UID`, `ROMAX_READER_IMAGE_TXT|DOCX|PDF|XLSX` (identificadores `sha256:`). No acepta contraseñas ni claves.

Carpetas de sockets: una por servicio, propiedad de ese usuario, grupo `romax-link`, modo 2750. `clamd`: `LocalSocketGroup romax-av`, `LocalSocketMode 660`.

Salida 78: configuración rechazada. 69: base, inicio de sesión o Docker no disponibles, o ya hay otro lanzador.

Lo anterior describe el modo de pruebas. La única excepción es el modo `controlled` (un documento en el proyecto de producción, `ROMAX_PRUEBA_PRODUCCION_CONTROLADA.md`), que usa `ROMAX_ENVIRONMENT=controlled` y los ajustes `ROMAX_CONTROLLED_*` en lugar de `ROMAX_TEST_PROJECT_REF`.

## Instalación en el servidor (no ejecutada todavía)

1. Instalar Docker, ClamAV (`clamav-daemon`, `clamav-freshclam`) y Python 3.
2. Copiar un commit revisado a `/opt/romax`, propiedad de `root`: las unidades esperan `/opt/romax/workers/romax-extraction`.
3. Ejecutar `deploy/host_setup.sh`.
4. La distribución trae su propio `clamd`, que usaría el mismo socket: detener, deshabilitar y enmascarar `clamav-daemon.service` y `clamav-daemon.socket`. Aplicar `deploy/clamd.conf.snippet` y dejar `clamav-freshclam` activo.
5. Construir las imágenes, como hace CI, y anotar cada identificador en `/etc/romax/box.env`:

       cd /opt/romax/workers/romax-extraction
       docker pull python:3.12-slim-bookworm
       base=$(docker image inspect python:3.12-slim-bookworm --format '{{index .RepoDigests 0}}')
       python3 -m pip download --require-hashes --only-binary=:all: --no-deps -r requirements.pdf.lock -d .qa-pdf-wheels
       for kind in txt docx pdf xlsx; do
         docker build --network=none --build-arg BASE_IMAGE="$base" -f Dockerfile.$kind --iidfile /root/romax-$kind-iid .
       done

6. Copiar `deploy/romax-*.service` a `/etc/systemd/system/`, completar los `*.env` y arrancar en este orden: `romax-clamd`, `romax-box`, `romax-scan`, `romax-work`.

## Si el antivirus falla o no está listo

- Sin socket, sin respuesta o con firmas de más de 48 h no se certifica ni se lee nada.
- `romax-scan` requiere `romax-clamd`, pero no espera a que termine de cargar las firmas: mientras tanto responde «no disponible».
- Cada intento fallido cuenta. Tras 6 seguidos (unos 5 minutos) el trabajo queda aparcado hasta reiniciar `romax-work`: después de una caída larga, comprobar `clamd` y reiniciarlo.
- Si se detiene `romax-clamd` a mano, `romax-scan` también se detiene y hay que volver a arrancarlo.

## Limpieza de contenedores

Si muere la lectura, el lanzador termina el trabajo en curso (máximo 60 segundos) y borra el contenedor. Si muere el lanzador, el contenedor queda hasta que arranca el siguiente, que borra los que tienen la etiqueta `romax.reader=1`. Por eso el supervisor debe reiniciarlo solo.

## Firma de las constancias

La base solo acepta una constancia (limpia o infectada) con la firma HMAC-SHA256 de un secreto de 32 bytes que tiene el escáner. El secreto se guarda en `romax_scan_private.signing_keys`, que la API no expone ni con la clave de servicio. Sin fila, no se acepta ninguna constancia. La lectura no lo recibe: si lo tiene en su entorno, no arranca.

Rotación: insertar el nuevo, reiniciar el escáner con él y borrar el anterior. Si se sospecha que se filtró, borrar primero el anterior y revisar las constancias emitidas desde entonces.

El lector vuelve a escanear cada archivo con su escáner antes de tomar el trabajo, así que una constancia falsa en la base no le hace saltarse el antivirus. La firma protege la barrera de la base frente a otros llamantes.

## Errores de la API

PostgREST 14 reintenta sin fin una función que falla con `40001` ([nota de Supabase](https://supabase.com/kb/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b)). Los servicios llaman a envolturas `romax_svc_*` que devuelven `P0001` con el mismo mensaje. No deben llamar a las funciones originales.

## Protección contra producción

1. La referencia de producción en cualquier ajuste, o una clave de administrador, detiene el arranque.
2. La API debe ser la de la referencia de pruebas declarada, por HTTPS verificado.
3. La base debe tener la marca de pruebas. Ninguna migración la crea.
4. Cada usuario debe tener exactamente su rol; una sesión con otro rol se rechaza.

## Base de pruebas (lo ejecuta la persona responsable)

```sql
INSERT INTO romax_runtime_private.test_marker(project_ref) VALUES ('<referencia de pruebas>');
INSERT INTO romax_extract_private.reading_switch VALUES ('<organización de prueba>', true);
-- Generar en la máquina del escáner (openssl rand -hex 32); no guardar en el repositorio ni en el historial.
INSERT INTO romax_scan_private.signing_keys(secret) VALUES (decode('<64 caracteres hexadecimales>', 'hex'));
```

Los tres usuarios (`romax_scan_api`, `romax_work_api`, `romax_reader`) se crean con la API de administración de Auth, con el rol en el campo `role`. No se crean accesos a la base.

## Riesgos que cubren los cambios

- Quien tome el proceso de lectura ya no tiene la clave de servicio, ni acceso a Docker, ni puede hablar con ClamAV ni leer las credenciales de los otros procesos.
- No puede descargar archivos de trabajos terminados, sin solicitud o de organizaciones apagadas.

## Riesgos que permanecen

- **Lectura comprometida:** con su usuario de la API puede tomar o abrir trabajos pendientes de cualquier organización activada, de a pocos, y leer esos archivos; también puede guardar un resultado falso para un trabajo que tomó. La separación por organización la garantiza la base para las personas, no contra este proceso.
- **Lanzador:** el grupo `docker` equivale a administrar la máquina. Quien lo tome puede leer las credenciales de los demás. Su superficie es pequeña y no interpreta documentos, pero no es una barrera. Alternativa: Docker sin privilegios (rootless) para `romax-box`, o gVisor, o una máquina aparte solo para leer. No probado aquí.
- **Tablas `net.*`:** `pg_net` concede a `PUBLIC` privilegios sobre su cola y sus respuestas, y el propietario del proyecto puede no tener permiso para revocarlos. Por eso los servicios no usan conexión SQL: la API no expone ese esquema. No se debe añadir `net` a los esquemas expuestos ni entregar accesos SQL a estos servicios. Revocar el permiso, si se quiere, requiere pedirlo a Supabase.
- **Misma máquina y mismo núcleo:** un fallo del núcleo o del motor de contenedores rompe la separación entre usuarios.
- **Clave de servicio:** sigue dando control sobre los datos del producto: puede leer archivos, cambiar filas y usuarios, y tomar y guardar trabajos que ya tengan una constancia real, con resultados inventados (la revisión humana es el control). Ya no basta para emitir constancias por la API.
- **Quién sí puede falsificar constancias:** quien tenga acceso SQL de propietario del proyecto (panel de Supabase, clave de la base o un token de la API de administración), que puede leer o añadir secretos, y quien controle el proceso o la máquina del escáner.
- **Usuarios de los servicios:** cada uno puede cambiar su propia contraseña (deja el servicio parado) y ejecutar lo que la base concede a cualquiera (`PUBLIC`). La prueba imprime esa lista en el registro (`REPORT`).
- **Lo que no cubre:** un antivirus puede no detectar un archivo malicioso. Una prueba automática en verde demuestra los casos probados, no que el sistema sea seguro.

## Falta para un servidor aislado

Proyecto Supabase de pruebas con las migraciones; servidor con los tres usuarios y sus unidades de servicio; `clamd` y `freshclam`; Docker (preferible rootless) e imágenes fijadas por digest; salida de red limitada a la base, Storage, Auth y firmas; rotación de credenciales y registros; alertas; y las decisiones de proveedor, gasto y responsable (ver PR #221).
