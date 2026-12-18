# Adjuntos ROMAX — tres procesos separados

Candidato de repositorio. Nada instalado. Apagado por defecto y solo para archivos sintéticos en un entorno de pruebas.

## Quién tiene qué

| | Escáner (`scanner_service.py`) | Lectura (`worker_service.py`) | Lanzador (`box_service.py`) |
|---|---|---|---|
| Hace | comprueba bytes, escanea y registra la constancia | toma trabajos, descarga y guarda | arranca el contenedor lector y lo borra |
| Usuario de Linux | `romax-scan` | `romax-work` | `romax-box` |
| Grupos | `romax-av`, `romax-link` | `romax-link` | `romax-link`, `docker` |
| Base | miembro solo de `romax_scanner` | miembro solo de `romax_worker` | ninguna |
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

Escáner y lectura: `ROMAX_ENVIRONMENT=test`, `ROMAX_TEST_PROJECT_REF`, `ROMAX_DB_HOST`, `ROMAX_DB_PORT`, `ROMAX_DB_NAME`, `ROMAX_DB_SSLROOTCERT` (fuera de local), `ROMAX_ALLOWED_HASHES_FILE`, `ROMAX_SCANNER_SOCKET`.

Escáner: `ROMAX_SCANNER_DB_USER`, `ROMAX_SCANNER_DB_PASSWORD`, `ROMAX_CLAMD_SOCKET`, `ROMAX_CLAMD_UID`, `ROMAX_CLAMD_GID`, `ROMAX_WORKER_UID`.

Lectura: `ROMAX_WORKER_DB_USER`, `ROMAX_WORKER_DB_PASSWORD`, `ROMAX_STORAGE_URL`, `ROMAX_STORAGE_ANON_KEY`, `ROMAX_READER_EMAIL`, `ROMAX_READER_PASSWORD`, `ROMAX_SCANNER_UID`, `ROMAX_BOX_SOCKET`, `ROMAX_BOX_UID`.

Lanzador: `ROMAX_BOX_SOCKET`, `ROMAX_WORKER_UID`, `ROMAX_READER_IMAGE_TXT|DOCX|PDF|XLSX` (identificadores `sha256:`). No acepta contraseñas ni claves.

Carpetas de sockets: una por servicio, propiedad de ese usuario, grupo `romax-link`, modo 2750. `clamd`: `LocalSocketGroup romax-av`, `LocalSocketMode 660`.

Salida 78: configuración rechazada. 69: base, inicio de sesión o Docker no disponibles, o ya hay otro lanzador.

## Limpieza de contenedores

Si muere la lectura, el lanzador termina el trabajo en curso (máximo 60 segundos) y borra el contenedor. Si muere el lanzador, el contenedor queda hasta que arranca el siguiente, que borra los que tienen la etiqueta `romax.reader=1`. Por eso el supervisor debe reiniciarlo solo.

## Protección contra producción

1. La referencia de producción en cualquier ajuste, o una clave de administrador, detiene el arranque.
2. Base y Storage deben pertenecer a la referencia de pruebas declarada, con TLS verificado.
3. La base debe tener la marca de pruebas. Ninguna migración la crea.
4. El usuario de base y el usuario lector deben tener solo su rol.

## Base de pruebas (lo ejecuta la persona responsable)

```sql
INSERT INTO romax_runtime_private.test_marker(project_ref) VALUES ('<referencia de pruebas>');
CREATE ROLE romax_issuer_login LOGIN PASSWORD '<generada>'; GRANT romax_scanner TO romax_issuer_login;
CREATE ROLE romax_worker_login LOGIN PASSWORD '<generada>'; GRANT romax_worker TO romax_worker_login;
INSERT INTO romax_extract_private.reading_switch VALUES ('<organización de prueba>', true);
```

El usuario lector se crea con la API de administración de Auth, con `"role": "romax_reader"`.

## Riesgos que cubren los cambios

- Quien tome el proceso de lectura ya no tiene la clave de servicio, ni acceso a Docker, ni puede hablar con ClamAV ni leer las credenciales de los otros procesos.
- No puede descargar archivos de trabajos terminados, sin solicitud o de organizaciones apagadas.

## Riesgos que permanecen

- **Lectura comprometida:** con su usuario de base puede tomar o abrir trabajos pendientes de cualquier organización activada, de a pocos, y leer esos archivos; también puede guardar un resultado falso para un trabajo que tomó. La separación por organización la garantiza la base para las personas, no contra este proceso.
- **Lanzador:** el grupo `docker` equivale a administrar la máquina. Quien lo tome puede leer las credenciales de los demás. Su superficie es pequeña y no interpreta documentos, pero no es una barrera. Alternativa: Docker sin privilegios (rootless) para `romax-box`, o gVisor, o una máquina aparte solo para leer. No probado aquí.
- **Tablas `net.*`:** la extensión de llamadas HTTP (`pg_net`) concede a todos la lectura de su cola y sus respuestas. El rol lector no tiene contraseña de base y la API no expone ese esquema, pero los accesos con contraseña (escáner y lectura) sí podrían consultarlas. En un proyecto real esa cola puede contener cabeceras con claves de tareas programadas; hay que revisarlo y revocar ese permiso antes de entregar estos accesos.
- **Misma máquina y mismo núcleo:** un fallo del núcleo o del motor de contenedores rompe la separación entre usuarios.
- **Usuario lector:** puede cambiar su propia contraseña (deja el servicio parado) y ejecutar lo que la base concede a cualquiera (`PUBLIC`). La prueba imprime esa lista en el registro (`REPORT`).
- **Lo que no cubre:** un antivirus puede no detectar un archivo malicioso. Una prueba automática en verde demuestra los casos probados, no que el sistema sea seguro.

## Falta para un servidor aislado

Proyecto Supabase de pruebas con las migraciones; servidor con los tres usuarios y sus unidades de servicio; `clamd` y `freshclam`; Docker (preferible rootless) e imágenes fijadas por digest; salida de red limitada a la base, Storage, Auth y firmas; rotación de credenciales y registros; alertas; y las decisiones de proveedor, gasto y responsable (ver PR #221).
