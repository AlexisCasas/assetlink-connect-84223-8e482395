# Lectores con Podman sin privilegios y guardia de capacidad (borrador)

Estado: **código y plantillas listos para revisar; NADA instalado ni probado en la VPS.** Los límites son ajustes, no garantías.

## 1. Por qué
En la VPS compartida el Docker es de todos los proyectos. `romax-box` pertenece hoy al grupo `docker`, lo que equivale a root sobre ese daemon. Con Podman sin privilegios, `romax-box` tiene su propio almacenamiento y no toca el daemon de nadie.

## 2. Compatibilidad comprobada
Comprobada contra la documentación y el código fuente de Podman **v4.9.3** (la versión de Ubuntu 24.04), **no ejecutando Podman**:

| Lo que usa el lanzador | Podman 4.9.3 | Fuente |
|---|---|---|
| `create --pull=never --name --label -i` | existe | docs de `create`, opción `--pull never` |
| `--network=none`, `--ipc=none`, `--read-only`, `--user`, `--cap-drop=ALL`, `--tmpfs`, `--ulimit` | existen | docs de opciones |
| `--security-opt=no-new-privileges=true` | acepta `=true` y `=false` | `pkg/specgenutil/specgen.go` (ParseBool) |
| `--log-driver=none` | existe (`k8s-file`, `journald`, `none`) | docs |
| `--memory`, `--memory-swap`, `--pids-limit` | existen; en cgroup v2 sin privilegios necesitan el controlador delegado | docs / troubleshooting |
| `--cpus` | existe, **pero Ubuntu delega solo `memory pids` a los usuarios**: falla con error si `cpu` no está delegado | troubleshooting nº 26 |
| `start -ai`, `rm -f`, `ps -aq --filter label=` | existen con la misma sintaxis | docs |

## 3. Qué cambia en el código
- `ROMAX_CONTAINER_CLI` (`docker` por defecto | `podman`), `ROMAX_READER_MEMORY` (256m), `ROMAX_READER_CPUS` (1; `off` lo omite), `ROMAX_READER_PIDS` (32). Valores validados; uno inválido detiene el servicio (exit 78).
- Con el valor por defecto el comando de `create` es **idéntico** al de siempre (hay una prueba que compara la lista completa).
- Los flags de aislamiento (red, root de solo lectura, capacidades, usuario, no-new-privileges) **no son configurables**.
- Al arrancar con Podman el lanzador pregunta a Podman si corre sin privilegios y qué controladores cgroup tiene; si falta uno que un límite necesita, **no arranca** (así un límite no se pierde en silencio).
- Plantillas nuevas (borrador): `deploy/romax-box-podman.service` y `deploy/containers.conf`. `host_setup.sh` y la unidad con Docker **no cambian**.

## 4. Lo que no se pudo evitar (para la revisión de seguridad)
`newuidmap`/`newgidmap` son ayudantes con privilegios: con `NoNewPrivileges=true` Podman sin privilegios no arranca. La unidad Podman usa `NoNewPrivileges=false`; es la única protección de la unidad Docker que no se mantiene. Se compensa con: usuario dedicado sin shell, sin grupo `docker`, `ProtectSystem=strict`, `MemoryMax/CPUQuota/TasksMax`, y lectores sin red, solo lectura y sin capacidades. Hay que decidir en la revisión si es aceptable.

## 5. Pendiente de probar en un ensayo aislado (no hecho)
1. Que Podman arranque bajo esa unidad (AppArmor de Ubuntu 24.04 restringe namespaces de usuario; `XDG_RUNTIME_DIR`; `runc` sin `crun`).
2. Que `Delegate=cpu memory pids` entregue los tres controladores y `podman info` los muestre en el formato que el lanzador espera (`{{.Host.Security.Rootless}}`, `{{.Host.CgroupControllers}}`).
3. Que los límites se apliquen de verdad (contenedor que pide más memoria y es detenido; fork-bomb acotada por `pids`).
4. Cargar las cuatro imágenes en el almacenamiento propio (`podman load`) y usar sus identificadores.
5. Las pruebas reales de lectura (`test_broker`, `test_*_reader`) con `ROMAX_CONTAINER_CLI=podman`.

## 6. Guardia de capacidad (`capacity_guard.py`)
Antes de cada pasada del servicio de lectura, y entre trabajos, se lee `/proc/pressure/cpu`, `/proc/stat` (steal en una ventana de 0,5 s) y `/proc/meminfo`.
- Sobre un límite: **no se pide nada a la cola, no se reclama ni se lee** ningún trabajo. Un solo aviso (`capacity_held`) con solo números.
- Reanuda tras `ROMAX_GUARD_RESUME_SAMPLES` (3) muestras seguidas por debajo del `ROMAX_GUARD_RESUME_RATIO` (0,8) de cada límite; una muestra mala reinicia la cuenta.
- **Un error al medir (archivo ausente, texto ilegible, valor imposible, contadores que no avanzan, kernel sin PSI) deja la lectura detenida** y se avisa una vez.
- Ajustes: `ROMAX_GUARD_CPU_PSI_MAX` (50), `ROMAX_GUARD_STEAL_MAX` (25), `ROMAX_GUARD_MEM_MIN_MIB` (3000). Un valor inválido detiene el servicio; nunca relaja la guardia.
- **Los valores por defecto son provisionales**: salen de una medición parcial (1 h de 48). No están demostrados como seguros y se revisarán con la medición completa.

## 7. Comprobación previa de credenciales (`preflight.py`)
Solo lectura. Se ejecuta COMO cada usuario de servicio con su `.env` cargado por systemd (`systemd-run --pipe --wait -p User=romax-work -p EnvironmentFile=/etc/romax/worker.env python3 preflight.py worker`). Imprime `PASS` o `FAIL nombre: palabra-fija` (nunca mensajes, valores ni nombres del entorno), así que la salida se puede pegar sin riesgo. Comprueba: ajustes aceptados (solo proyecto de pruebas), lista de hashes legible, la cuenta inicia sesión con exactamente su rol y la base lleva la marca de pruebas, y (worker) la cuenta de lectura inicia sesión con su rol. Pruebas: `test_preflight.py` (7, red simulada; verifican que ninguna clave aparece en la salida).

## 8. Motor de contenedores
Podman usa `crun` (paquete propio de ROMAX), no el `runc` que instaló Docker: así una actualización de Docker no cambia cómo corren los lectores. Instalación simulada en la VPS: 16 paquetes nuevos, 0 actualizados, 0 eliminados, unos 170 MB.

## 9. Hallazgos del ensayo en un entorno desechable (Ubuntu 24.04, systemd 255, cgroup v2)
- Sin `DelegateSubgroup=supervisor`, Podman sin privilegios IGNORA en silencio `--memory`, `--pids-limit` y `--cpus` (el contenedor corre en el cgroup de la unidad y hereda sus topes). `podman info` y `verify_controls` pasan igualmente. Con el subgrupo, los contenedores reciben 256 MiB / 32 procesos / 1 CPU reales. Ya esta en `romax-box-podman.service`.
- systemd expande `${VAR}` y `%` en las lineas `Exec*`: ninguna puede usarlos (hay una prueba).
- `freshclam` necesita unos 720 MiB al comprobar las bases; 512 MiB no bastan.
- El cliente del producto (`clamav_guard`) exige que el socket de clamd no tenga permisos de grupo ni de otros (modo 600) salvo que se nombre el grupo.
- Ubuntu 24.04 no trae `clamdscan` en los paquetes del ensayo; se usa el cliente del producto.

## 10. Hallazgos del primer ensayo en la VPS real (2026-12-27) y su corrección
- `verify_controls` ya no pregunta a Podman qué controladores cree tener (`podman info` los lista vacíos con `DelegateSubgroup=supervisor` aunque los límites sí se apliquen, y con otras configuraciones puede decir que sí sin aplicarlos). Ahora lanza un contenedor descartable con exactamente los límites del lector (`--memory`, `--memory-swap`, `--cpus`, `--pids-limit`, sin red, sin descarga) y lee lo que el NÚCLEO aplica (`memory.max`, `pids.max`, `cpu.max`). Si alguno no coincide, el lanzador no arranca (exit 78). Las pruebas incluyen los casos «sin límite», «hereda los límites de la unidad» y «respuesta incompleta».
- El perfil AppArmor de Ubuntu para `/usr/sbin/clamd` solo permite leer `/etc/clamav/clamd.conf` y escribir el socket en `/run/clamav/clamd.ctl`. Una configuración o un socket en otra ruta se deniegan (no se debilita el perfil: se usan sus rutas).
- Los paquetes de Podman activan por sí solos `podman-restart.service` (que ejecuta `podman start --all` como root y crea `/var/lib/containers`); hay que enmascarar las unidades de sistema de Podman antes de instalar.
