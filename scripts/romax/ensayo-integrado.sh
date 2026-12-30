#!/bin/bash
# ENSAYO INTEGRADO DE ROMAX EN LA VPS (proyecto de pruebas de Supabase, archivos ficticios).   *** NO EJECUTADO EN LA VPS. ***
# Solo se ejecuta tras la confirmacion escrita del propietario, etapa por etapa, con el propietario presente.
#
#   ensayo-integrado.sh ver <etapa>      imprime EXACTAMENTE lo que haria la etapa, sin ejecutar nada (no necesita root)
#   ensayo-integrado.sh <etapa>          la ejecuta (root)
# Etapas, en orden:
#   previo instalar imagenes firmas credenciales datos arrancar ronda1 ronda2 ronda3 detener revertir verificar
# (datos va ANTES de arrancar: los servicios inician sesion al arrancar y necesitan sus cuentas y la marca del proyecto de pruebas.)
# Las etapas datos/ronda1/ronda2 terminan pidiendo UN paso al propietario del proyecto de pruebas (pegar un SQL en su editor).
#
# Alcance: usuarios romax-scan, romax-work, romax-box; grupos romax-av, romax-link; romax.slice; carpetas /opt/romax /etc/romax
#          /var/lib/romax-box /var/lib/romax-install; unidades romax-* (nunca habilitadas); y los paquetes NUEVOS del manifiesto.
# Prohibido por diseno: tocar Docker (ni su grupo ni su socket), Caddy/edge-proxy, WACRM, DentalPin, Supabase de produccion,
#          TAC/Squid (puerto 3128), swap, firewall, volumenes, caches, cron ajeno, ni otros usuarios. Sin Gmail, sin proveedor de IA,
#          sin documentos reales: solo los tres archivos ficticios del ensayo. Salida de red: solo Supabase de pruebas y las firmas de ClamAV.
set -euo pipefail

# ---------- parametros (todos visibles aqui) ----------
CODE_TAR=${ROMAX_CODE_TAR:-/root/romax-ensayo/romax-integrado.tar}
CODE_SHA256=${ROMAX_CODE_SHA256:-REEMPLAZAR-POR-EL-SHA256-DEL-TAR}   # sha256 del tar (git archive del commit indicado en el PR)
SANIDAD=/root/romax-ensayo/sanidad-vps.sh
TEST_REF=${ROMAX_ENSAYO_REF:-hrqfgjybwqmzflbljmdy}                  # proyecto de pruebas OneFacility-ENSAYO-adjuntos (NUNCA produccion)
PROD_REF=hplchnsseylngjopgbtl
API_URL=${ROMAX_ENSAYO_API:-https://$TEST_REF.supabase.co}
BASE_IMAGE=docker.io/library/python:3.12-slim-bookworm
PKGS="clamav clamav-daemon clamav-freshclam podman uidmap crun"
EXPECT_NEW_PKGS=${ROMAX_EXPECT_NEW_PKGS:-16}
SLICE=romax.slice
PODMAN_UNITS="podman.service podman.socket podman-restart.service podman-auto-update.service podman-auto-update.timer podman-clean-transient.service"
CLAM_UNITS="clamav-daemon.service clamav-daemon.socket clamav-freshclam.service"
ROMAX_UNITS="romax-clamd.service romax-box-podman.service romax-scan.service romax-work.service"
CLAM_SOCK=/run/clamav/clamd.ctl
CLAM_CONF=/etc/clamav/clamd.conf
AAPROF=/etc/apparmor.d/usr.sbin.clamd
USER_BOX=romax-box; USER_SCAN=romax-scan; USER_WORK=romax-work
USERS="$USER_SCAN $USER_WORK $USER_BOX"
GROUPS_ROMAX="romax-av romax-link"
SUBID_RANGE=400000-465535
STATE=${ROMAX_STATE:-/var/lib/romax-install}; LOG=$STATE/ensayo.log; MAN=$STATE/manifest; INTEG=$STATE/integrado
CODE=/opt/romax/workers/romax-extraction
DRIVER=/opt/romax/scripts/qa/romax_integrado_driver.py
PYSETUP=$CODE/integrado_setup.py
OPERADOR=/etc/romax/operador.env      # lo coloca el propietario con su propia sesion (nunca por el chat); contiene la clave de administrador del proyecto de PRUEBAS
# limites duros (todo corre dentro de romax.slice)
SLICE_MEM=3300M; SLICE_CPU=100%; SLICE_TASKS=600; SLICE_IOWEIGHT=10; SLICE_CPUWEIGHT=20
BOX_MEM=768M; BOX_TASKS=256; CLAMD_HIGH=2300M; CLAMD_MAX=2600M; FRESH_MEM=1500M; SVC_MEM=256M; SVC_TASKS=64
# condiciones para empezar (los valores por defecto son los de la VPS)
MIN_MEM_INSTALL=${ROMAX_MIN_MEM_INSTALL:-4500}; MIN_MEM_CLAMD=${ROMAX_MIN_MEM_CLAMD:-5000}; MAX_PSI=${ROMAX_MAX_PSI:-25}; MIN_DISK_GB=${ROMAX_MIN_DISK_GB:-10}
# umbrales de parada del vigilante (dos lecturas seguidas, una cada 5 s) y tiempo maximo. PROVISIONALES: se recalibran con las 48 h completas.
STOP_MEM=${ROMAX_STOP_MEM:-2500}; STOP_PSI=${ROMAX_STOP_PSI:-60}; STOP_STEAL=${ROMAX_STOP_STEAL:-30}; STOP_DISK_GB=6; STOP_BOX_MB=2048; STOP_CLAM_MB=1024
MAX_SECONDS=${ROMAX_MAX_SECONDS:-10800}
# esperas del ensayo
READ_TIMEOUT=${ROMAX_READ_TIMEOUT:-900}

export NEEDRESTART_MODE=l DEBIAN_FRONTEND=noninteractive LC_ALL=C
DRY=0
if [ "${1:-}" = ver ]; then DRY=1; shift; fi
STAGE="${1:-}"

# ---------- utilidades ----------
say(){ echo "[romax] $*"; }
log(){ if [ $DRY = 1 ]; then return 0; fi; mkdir -p "$STATE"; echo "$(date -u +%FT%TZ) $*" >> "$LOG"; echo "[romax] $*"; }
x(){ if [ $DRY = 1 ]; then printf '  + %s\n' "$*"; else "$@"; fi; }
manifest(){ if [ $DRY = 1 ]; then printf '  + (manifiesto) %s\n' "$*"; else echo "$*" >> "$MAN"; fi; }
mem(){ awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo; }
psi(){ awk '/^some/{split($2,a,"=");print int(a[2])}' /proc/pressure/cpu; }
disk_gb(){ df -BG --output=avail / | tail -1 | tr -dc 0-9; }
need_root(){ [ $DRY = 1 ] || [ "$(id -u)" = 0 ] || { echo "hace falta root"; exit 2; }; }
fail(){ log "FALLO en $STAGE: $*"; [ $DRY = 1 ] || systemctl stop $SLICE 2>/dev/null || true; exit 1; }
trap 'rc=$?; if [ $DRY = 0 ] && [ $rc != 0 ]; then echo "$(date -u +%FT%TZ) error rc=$rc en etapa ${STAGE}" >> "$LOG" 2>/dev/null; systemctl stop '"$SLICE"' 2>/dev/null || true; fi' EXIT
pass(){ log "PASA  $*"; }
bad(){ log "FALLA $*"; RESULT=1; }
RESULT=0
# la produccion nunca: ni como referencia ni como direccion
case "$TEST_REF$API_URL" in *$PROD_REF*) echo "REFUSADO: la referencia o la direccion es la de produccion"; exit 3;; esac

listados(){ ls -1 /etc /opt /var/lib /usr/local/bin /etc/systemd/system /etc/apparmor.d /etc/apparmor.d/local /run 2>/dev/null | grep -vx adduser || true; }
aa_estado(){ if [ -r /sys/kernel/security/apparmor/profiles ]; then sed 's/ (.*//' /sys/kernel/security/apparmor/profiles | sort; else echo "apparmor-no-disponible"; fi; }
uid_list(){ for u in $USERS clamav; do id -u $u 2>/dev/null || true; done | tr '\n' ' '; }

# Borra una carpeta SOLO si se DEMUESTRA que la creo este ensayo y que nada ni nadie mas la usa. Guarda evidencia antes de borrar.
#   retirar <ruta> [vacio-de-podman]
retirar(){
  local p=$1 ev=$STATE/retirada n; n=$(echo "$p" | tr '/' '_')
  [ $DRY = 1 ] && { echo "  + retirar $p: solo si (1) no es enlace ni punto de montaje, (2) nacio despues de $STATE/inicio-instalacion, (3) ningun paquete es dueno de la ruta, (4) ningun proceso la tiene abierta, (5) todo su contenido es de root, de los usuarios romax-*, de clamav o del rango subuid $SUBID_RANGE; guarda 'find -ls' en $ev y luego rm -rf --one-file-system"; return 0; }
  [ -e "$p" ] || { log "retirar: $p no existe (nada que retirar)"; return 0; }
  mkdir -p $ev
  [ ! -L "$p" ] || { bad "$p es un enlace: no se borra"; return 0; }
  mountpoint -q "$p" && { bad "$p es un punto de montaje: no se borra"; return 0; }
  local b ini; b=$(stat -c %W "$p"); ini=$(stat -c %Y $STATE/inicio-instalacion)
  { [ "${b:-0}" -gt 0 ] && [ "$b" -ge "$ini" ]; } || { bad "no puedo demostrar que $p nacio durante el ensayo (nacimiento=${b:-?}, inicio=$ini): NO se borra"; return 0; }
  dpkg -S "$p" >/dev/null 2>&1 && { bad "algun paquete instalado es dueno de $p: NO se borra"; return 0; }
  find /proc/[0-9]*/fd /proc/[0-9]*/cwd -maxdepth 0 -lname "$p*" 2>/dev/null | grep -q . && { bad "algun proceso tiene abierto algo en $p: NO se borra"; return 0; }
  local ajeno; ajeno=$(find "$p" -xdev -printf '%U\n' 2>/dev/null | sort -u | awk -v lo=${SUBID_RANGE%-*} -v hi=${SUBID_RANGE#*-} -v list="$(cat $STATE/uids)" 'BEGIN{n=split(list,a," ");for(i=1;i<=n;i++)ok[a[i]]=1} $1!=0 && !($1 in ok) && ($1<lo || $1>hi){print $1}')
  [ -z "$ajeno" ] || { bad "$p contiene archivos de otros usuarios (uid: $(echo $ajeno)): NO se borra"; return 0; }
  if [ "${2:-}" = vacio-de-podman ]; then [ "$(cat $STATE/podman-root-vacio 2>/dev/null)" = si ] || { bad "no se demostro que Podman de root en $p estuviera vacio: NO se borra"; return 0; }; fi
  find "$p" -xdev -ls > $ev/$n.txt 2>/dev/null; du -sk "$p" | cut -f1 > $ev/$n.kb
  log "retirando $p: $(wc -l < $ev/$n.txt) elementos, $(cat $ev/$n.kb) KB (lista en $ev/$n.txt)"
  rm -rf --one-file-system "$p"
}

# Ejecuta una orden DENTRO de romax.slice, con tope de tiempo, prioridad minima y medicion de su pico de memoria.
#   limited <segundos> <usuario|-> <MemoryMax> <TasksMax|-> <delegar:si|no> -- orden...
limited(){
  local secs=$1 user=$2 mem=$3 tasks=$4 deleg=$5; shift 6
  local props=(--slice=$SLICE --quiet --pipe --wait --collect -p RuntimeMaxSec="$secs" -p MemoryMax="$mem" -p MemorySwapMax=0
               -p CPUQuota=100% -p Nice=19 -p IOSchedulingClass=idle)
  [ "$tasks" = - ] || props+=(-p TasksMax="$tasks")
  [ "$deleg" = si ] && props+=(-p "Delegate=cpu memory pids" -p DelegateSubgroup=supervisor)
  [ "$user" = - ] || props+=(--uid="$user" --gid="$user")
  props+=(-E HOME=/var/lib/romax-box -E XDG_RUNTIME_DIR=/run/romax-box-xdg -E CONTAINERS_CONF=/etc/romax/containers.conf -E ROMAX_CONTAINER_CLI=podman)
  if [ $DRY = 1 ]; then printf '  + systemd-run %s -- %s\n' "${props[*]}" "$*"; return 0; fi
  systemd-run "${props[@]}" -- bash -c '
    cg=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup); case "$cg" in */supervisor) cg=$(dirname "$cg");; esac; "$@"; rc=$?
    echo "[uso] memoria maxima $(( $(cat $cg/memory.peak 2>/dev/null || echo 0) / 1048576 )) MiB; cpu $(awk "/^usage_usec/{print int(\$2/1000)}" $cg/cpu.stat 2>/dev/null) ms" >&2
    exit $rc' _ "$@"
}
as_box(){ limited 900 $USER_BOX $BOX_MEM $BOX_TASKS si -- "$@"; }

# el conductor (HTTP) del ensayo: se ejecuta como root, fuera del slice de servicios pero con tope de memoria
driver(){
  if [ $DRY = 1 ]; then echo "  + python3 -I $DRIVER --state $INTEG --operator $OPERADOR $*"; return 0; fi
  limited 1200 - 256M 32 no -- python3 -I $DRIVER --state $INTEG --operator $OPERADOR "$@" 2>&1 | tee -a $LOG | sed 's/^/    /'
  return ${PIPESTATUS[0]}
}
paso(){ driver "$@" && true || { bad "el conductor fallo en: $*"; fail "paso fallido: $*"; }; }

# ---------- vigilante: fichero propio, fuera del slice, solo LEE y solo detiene romax.slice ----------
write_vigilante(){
  if [ $DRY = 1 ]; then echo "  + escribe $STATE/vigilante.sh (modo 0700): cada 5 s mide memoria, presion CPU, steal, disco y tamano de /var/lib/romax-box y /var/lib/clamav; cada 30 s los contenedores no sanos y los DENIED de AppArmor de ROMAX"; return; fi
  cat > $STATE/vigilante.sh <<EOS
#!/bin/bash
LOG=$LOG; SANIDAD=$SANIDAD
bad=0; n=0; end=\$(( \$(date +%s) + $MAX_SECONDS ))
jiff(){ awk '/^cpu /{print \$9" "\$2+\$3+\$4+\$5+\$6+\$7+\$8+\$9}' /proc/stat; }
prev=\$(jiff)
base=\$(bash \$SANIDAD rapida 2>/dev/null || echo 0)
stop(){ echo "\$(date -u +%FT%TZ) PARADA DEL VIGILANTE: \$1" >> \$LOG; systemctl stop $SLICE; exit 0; }
while [ \$(date +%s) -lt \$end ]; do
  sleep 5; n=\$((n+1)); cur=\$(jiff); set -- \$prev \$cur; st=\$(( 100*(\$3-\$1)/(\$4-\$2+1) )); prev=\$cur
  m=\$(awk '/MemAvailable/{print int(\$2/1024)}' /proc/meminfo); p=\$(awk '/^some/{split(\$2,a,"=");print int(a[2])}' /proc/pressure/cpu)
  d=\$(df -BG --output=avail / | tail -1 | tr -dc 0-9)
  if [ "\$m" -lt $STOP_MEM ] || [ "\$p" -gt $STOP_PSI ] || [ "\$st" -gt $STOP_STEAL ]; then bad=\$((bad+1)); else bad=0; fi
  [ \$bad -ge 2 ] && stop "carga ajena: memoria=\$m MiB presion=\$p steal=\$st"
  [ "\$d" -lt $STOP_DISK_GB ] && stop "disco libre \$d GB"
  b=\$(du -sm /var/lib/romax-box 2>/dev/null | cut -f1); [ "\${b:-0}" -gt $STOP_BOX_MB ] && stop "/var/lib/romax-box \$b MB"
  c=\$(du -sm /var/lib/clamav 2>/dev/null | cut -f1); [ "\${c:-0}" -gt $STOP_CLAM_MB ] && stop "/var/lib/clamav \$c MB"
  if [ \$((n % 6)) = 0 ]; then
    u=\$(bash \$SANIDAD rapida 2>/dev/null || echo 0); [ "\$u" -gt "\$base" ] && stop "hay \$u contenedores no sanos (antes \$base)"
    journalctl -k --no-pager --since "-40s" 2>/dev/null | grep 'apparmor="DENIED"' | grep -qE 'clamd|romax|podman|crun|conmon' && stop "AppArmor deniega algo a un programa de ROMAX"
  fi
done
echo "\$(date -u +%FT%TZ) PARADA POR TIEMPO ($MAX_SECONDS s)" >> \$LOG; systemctl stop $SLICE
EOS
  chmod 700 $STATE/vigilante.sh
}
start_vigilante(){
  write_vigilante
  if [ $DRY = 0 ] && systemctl is-active --quiet romax-vigilante.service; then log "el vigilante ya esta activo"; return 0; fi
  x systemd-run --quiet --unit=romax-vigilante --collect -p MemoryMax=64M -p CPUQuota=5% -p RuntimeMaxSec=$((MAX_SECONDS+60)) bash $STATE/vigilante.sh
  log "vigilante activo: para SOLO romax.slice si memoria<${STOP_MEM} MiB, presion CPU>${STOP_PSI}%, steal>${STOP_STEAL}% (2 lecturas seguidas), disco<${STOP_DISK_GB} GB, datos ROMAX>limite, contenedores ajenos no sanos, AppArmor deniega algo, o tras ${MAX_SECONDS}s"
}

# ---------- etapas ----------
st_previo(){  # SOLO LECTURA (salvo archivar evidencias anteriores y crear la carpeta de evidencias)
  need_root
  if [ $DRY = 1 ]; then echo "  (lectura) memoria libre >= ${MIN_MEM_INSTALL} MiB, presion CPU <= ${MAX_PSI}%, disco libre >= ${MIN_DISK_GB} GB, medicion de 48 h viva"
    echo "  (lectura) NO deben existir: usuarios clamav $USERS, grupos $GROUPS_ROMAX, /etc/clamav /var/lib/clamav /var/log/clamav /run/clamav /etc/containers /var/lib/containers /opt/romax /etc/romax /var/lib/romax-box /run/romax-box-xdg /etc/systemd/system/$SLICE"
    echo "  (lectura) NO deben existir tampoco: unidades en /etc/systemd/system de $PODMAN_UNITS $CLAM_UNITS $ROMAX_UNITS, ni procesos podman/conmon/crun/clamd/freshclam; el codigo ($CODE_TAR) debe coincidir con su sha256"
    echo "  (lectura) el proyecto de pruebas es '$TEST_REF', distinto de la produccion; la VPS debe alcanzar $API_URL (solo GET de salud)"
    echo "  (escritura minima) si ya hay evidencias de un ensayo anterior en $STATE, las archiva intactas en $STATE.anterior-<fecha>"
    echo "  (lectura) guarda en $STATE: paquetes, passwd, group, subuid, subgid, listados de /etc /opt /var/lib /usr/local/bin /etc/systemd/system /etc/apparmor.d /run, unidades fallidas, perfiles AppArmor y el sysctl apparmor_restrict_unprivileged_userns, y la sanidad 'antes'"; return; fi
  [ -e $STATE/ensayo.log ] && mv $STATE $STATE.anterior-$(date +%Y%m%d%H%M%S)
  mkdir -p $STATE; mkdir -p -m 700 $INTEG
  local M P D; M=$(mem); P=$(psi); D=$(disk_gb)
  log "previo: memoria libre ${M} MiB, presion CPU ${P}%, disco libre ${D} GB"
  [ "$M" -ge $MIN_MEM_INSTALL ] && [ "$P" -le $MAX_PSI ] && [ "$D" -ge $MIN_DISK_GB ] || fail "no es buen momento (se pide memoria>=${MIN_MEM_INSTALL}, presion<=${MAX_PSI}, disco>=${MIN_DISK_GB})"
  kill -0 "$(cat /root/romax-medicion/pid)" 2>/dev/null && log "medicion de 48 h viva (no se toca)" || log "AVISO: no veo la medicion de 48 h"
  for u in clamav $USERS; do getent passwd $u >/dev/null && fail "ya existe el usuario $u: algo compartido"; done
  for g in $GROUPS_ROMAX; do getent group $g >/dev/null && fail "ya existe el grupo $g: algo compartido"; done
  for p in /etc/clamav /var/lib/clamav /var/log/clamav /run/clamav /etc/containers /var/lib/containers /opt/romax /etc/romax /var/lib/romax-box /run/romax-box-xdg /etc/systemd/system/$SLICE; do [ -e $p ] && fail "ya existe $p: algo compartido"; done
  for p in $PKGS; do dpkg -s $p >/dev/null 2>&1 && fail "el paquete $p ya esta instalado: algo compartido"; done
  for u in $PODMAN_UNITS $CLAM_UNITS $ROMAX_UNITS; do [ -e /etc/systemd/system/$u ] && fail "ya existe /etc/systemd/system/$u: algo compartido"; done
  pgrep -x 'podman|conmon|crun|clamd|freshclam' >/dev/null && fail "ya hay procesos de podman/clamav en marcha: alguien los usa"
  [ -f $CODE_TAR ] && [ "$(sha256sum $CODE_TAR | cut -d' ' -f1)" = $CODE_SHA256 ] || fail "falta $CODE_TAR o su sha256 no coincide"
  [ -r $SANIDAD ] || fail "falta $SANIDAD"
  curl -fsS -m 15 -o /dev/null -w '' "$API_URL/auth/v1/health" -H 'apikey: x' 2>/dev/null && log "el proyecto de pruebas responde" || log "AVISO: $API_URL no respondio a la comprobacion de salud (puede pedir clave): se vuelve a probar al arrancar"
  [ -s $MAN ] && mv $MAN $MAN.anterior-$(date +%s)
  dpkg -l | awk '/^ii/{print $2}' | sort > $STATE/paquetes-antes.txt
  for f in passwd group subuid subgid; do cp -p /etc/$f $STATE/$f.antes; done
  listados | sort > $STATE/listado-antes.txt
  [ -e /run/adduser ] && echo si > $STATE/adduser-antes || true
  systemctl --failed --no-legend | awk '{print $2}' | sort > $STATE/fallidas-antes.txt
  aa_estado > $STATE/apparmor-antes.txt; sysctl -n kernel.apparmor_restrict_unprivileged_userns >> $STATE/apparmor-antes.txt 2>/dev/null || true
  bash $SANIDAD instantanea > $STATE/sanidad-antes.txt
  dpkg-query -W -f='${Package} ${Version}\n' | sort > $STATE/versiones-antes.txt
  local sim; sim=$(apt-get -s install --no-install-recommends $PKGS | awk '/^[0-9]+ upgraded,/{print $1, $3, $6}')
  [ "$sim" = "0 $EXPECT_NEW_PKGS 0" ] || fail "la simulacion de apt no da 0 actualizados, $EXPECT_NEW_PKGS nuevos, 0 eliminados (da: $sim)"
  log "previo OK: instantaneas guardadas, apt simulado = $EXPECT_NEW_PKGS paquetes nuevos y 0 eliminados"
}

st_instalar(){
  need_root
  [ $DRY = 1 ] || [ -s $STATE/sanidad-antes.txt ] || fail "ejecuta antes la etapa previo"
  x install -m 0600 /dev/null $STATE/inicio-instalacion
  for u in $CLAM_UNITS $PODMAN_UNITS; do x systemctl mask "$u"; manifest "mask $u"; done
  x nice -n 19 ionice -c3 apt-get install -y --no-install-recommends -o Acquire::Retries=0 -o Acquire::http::Timeout=30 $PKGS
  if [ $DRY = 0 ]; then
    dpkg -l | awk '/^ii/{print $2}' | sort > $STATE/paquetes-despues.txt
    comm -13 $STATE/paquetes-antes.txt $STATE/paquetes-despues.txt | sed 's/^/pkg /' >> $MAN
    comm -23 $STATE/paquetes-antes.txt $STATE/paquetes-despues.txt | grep -q . && fail "la instalacion elimino paquetes ajenos"
    dpkg-query -W -f='${Package} ${Version}\n' | sort | comm -23 $STATE/versiones-antes.txt - | grep -q . && fail "la instalacion cambio la version de un paquete existente"
    [ "$(grep -c '^pkg ' $MAN)" = $EXPECT_NEW_PKGS ] || fail "se instalaron $(grep -c '^pkg ' $MAN) paquetes, se esperaban $EXPECT_NEW_PKGS"
  else manifest "pkg <los 16 paquetes nuevos, uno por linea>"; fi
  # grupos y usuarios del ensayo: sin shell, sin home, SIN grupo docker. Solo romax-box tiene rango de subuid/subgid.
  for g in $GROUPS_ROMAX; do x groupadd --system $g; manifest "grupo $g"; done
  for u in $USERS; do x useradd --system --user-group --no-create-home --shell /usr/sbin/nologin $u; manifest "usuario $u"; done
  x usermod -aG romax-av,romax-link $USER_SCAN
  x usermod -aG romax-link $USER_WORK
  x usermod -aG romax-link $USER_BOX
  x usermod -aG romax-av clamav
  x usermod --add-subuids $SUBID_RANGE --add-subgids $SUBID_RANGE $USER_BOX; manifest "subid $USER_BOX $SUBID_RANGE"
  [ $DRY = 1 ] || uid_list > $STATE/uids      # para reconocer, tras borrar los usuarios, que archivos eran suyos
  x install -d -m 0755 /opt/romax /etc/romax;                                           manifest "dir /opt/romax"; manifest "dir /etc/romax"
  x install -d -m 0750 -o $USER_BOX -g $USER_BOX /var/lib/romax-box;                    manifest "dir /var/lib/romax-box"
  x install -d -m 0700 -o $USER_BOX -g $USER_BOX /run/romax-box-xdg;                    manifest "dir /run/romax-box-xdg"
  if [ $DRY = 1 ]; then echo "  + escribe /etc/systemd/system/$SLICE: MemoryMax=$SLICE_MEM MemorySwapMax=0 CPUQuota=$SLICE_CPU CPUWeight=$SLICE_CPUWEIGHT IOWeight=$SLICE_IOWEIGHT TasksMax=$SLICE_TASKS"
  else printf '[Unit]\nDescription=ROMAX ensayo: todo lo de ROMAX vive aqui y se detiene con este slice\n[Slice]\nMemoryMax=%s\nMemorySwapMax=0\nCPUQuota=%s\nCPUWeight=%s\nIOWeight=%s\nTasksMax=%s\n' \
        $SLICE_MEM $SLICE_CPU $SLICE_CPUWEIGHT $SLICE_IOWEIGHT $SLICE_TASKS > /etc/systemd/system/$SLICE; fi
  manifest "file /etc/systemd/system/$SLICE"
  x tar -x -C /opt -f $CODE_TAR                   # crea /opt/romax/workers/romax-extraction y /opt/romax/scripts/qa
  x chown -R root:root /opt/romax; x chmod -R go-w /opt/romax
  x install -m 0644 $CODE/deploy/containers.conf /etc/romax/containers.conf;           manifest "file /etc/romax/containers.conf"
  x install -m 0644 /dev/null /etc/romax/allowed-hashes.txt;                            manifest "file /etc/romax/allowed-hashes.txt"
  # unidades DEL PRODUCTO (sin tocarlas) y, aparte, un complemento por unidad con los limites del ensayo. Nunca se habilitan: no arrancan solas.
  for u in $ROMAX_UNITS; do x install -m 0644 $CODE/deploy/$u /etc/systemd/system/$u; manifest "file /etc/systemd/system/$u"; done
  if [ $DRY = 1 ]; then echo "  + escribe complementos /etc/systemd/system/romax-*.service.d/ensayo.conf: Slice=$SLICE, MemorySwapMax=0, Nice=19, TasksMax; clamd: MemoryHigh=$CLAMD_HIGH MemoryMax=$CLAMD_MAX CPUQuota=100%; box: MemoryMax=$BOX_MEM TasksMax=$BOX_TASKS; scan y work: MemoryMax=$SVC_MEM TasksMax=$SVC_TASKS; clamd ademas 'SupplementaryGroups=romax-av'"
  else
    mk(){ mkdir -p /etc/systemd/system/$1.service.d; printf '[Service]\nSlice=%s\nMemorySwapMax=0\nNice=19\n%b' "$SLICE" "$2" > /etc/systemd/system/$1.service.d/ensayo.conf; manifest "dir /etc/systemd/system/$1.service.d"; manifest "file /etc/systemd/system/$1.service.d/ensayo.conf"; }
    mk romax-clamd "MemoryHigh=$CLAMD_HIGH\nMemoryMax=$CLAMD_MAX\nCPUQuota=100%\nTasksMax=64\n"
    mk romax-box-podman "MemoryMax=$BOX_MEM\nTasksMax=$BOX_TASKS\nCPUQuota=100%\n"
    mk romax-scan "MemoryMax=$SVC_MEM\nTasksMax=$SVC_TASKS\nCPUQuota=50%\n"
    mk romax-work "MemoryMax=$SVC_MEM\nTasksMax=$SVC_TASKS\nCPUQuota=50%\n"
  fi
  # clamd: la configuracion del producto (deploy/clamd.conf.snippet) en la ruta que su perfil AppArmor deja leer; el perfil NO se toca
  if [ $DRY = 1 ]; then echo "  + guarda $CLAM_CONF del paquete en $STATE/clamd.conf.paquete y lo SUSTITUYE por la configuracion del ensayo (socket $CLAM_SOCK modo 660 grupo romax-av como en el producto, LogFile /var/log/clamav/clamd.log, ConcurrentDatabaseReload no, MaxThreads 2); se borra al purgar"
  else
    [ -e $CLAM_CONF ] && cp -p $CLAM_CONF $STATE/clamd.conf.paquete
    sha256sum $AAPROF /etc/apparmor.d/local/usr.sbin.clamd 2>/dev/null > $STATE/apparmor-clamd.sha256 || true
    { echo "# clamd del ensayo ROMAX (sustituye al del paquete durante el ensayo; se borra al purgar)."
      echo "DatabaseDirectory /var/lib/clamav"; echo "FixStaleSocket yes"; echo "LogFile /var/log/clamav/clamd.log"; echo "LogTime yes"
      echo "MaxThreads 2"; echo "ConcurrentDatabaseReload no"
      grep -v '^#' $CODE/deploy/clamd.conf.snippet | grep -v '^$'; } > $CLAM_CONF
  fi
  manifest "file $CLAM_CONF"
  x systemctl daemon-reload                       # recarga las definiciones; NO reinicia ningun servicio ni habilita nada
  log "instalado: $(grep -c . $MAN 2>/dev/null || echo 0) lineas en el manifiesto"
}

st_imagenes(){
  need_root; start_vigilante
  say "--- imagen base (unica descarga externa de contenedores: Docker Hub) y los lectores TXT y XLSX, construidos SIN red; DOCX y PDF quedan con una imagen que rechaza todo"
  as_box podman pull $BASE_IMAGE
  if [ $DRY = 1 ]; then echo "  + base=\$(podman image inspect $BASE_IMAGE --format '{{index .RepoDigests 0}}')"; BASE='<base@sha256>'
  else BASE=$(as_box podman image inspect $BASE_IMAGE --format '{{index .RepoDigests 0}}' 2>/dev/null | tail -1); fi
  for k in txt xlsx; do as_box podman build --network=none --build-arg BASE_IMAGE="$BASE" -f $CODE/Dockerfile.$k --iidfile /var/lib/romax-box/$k.iid $CODE; done
  if [ $DRY = 1 ]; then echo "  + escribe /var/lib/romax-box/Dockerfile.rechaza (FROM base; USER 65532; ENTRYPOINT [\"false\"]) y la construye dos veces (docx, pdf)"
  else printf 'ARG BASE_IMAGE\nFROM ${BASE_IMAGE}\nUSER 65532:65532\nENTRYPOINT ["false"]\n' > /var/lib/romax-box/Dockerfile.rechaza; chown $USER_BOX:$USER_BOX /var/lib/romax-box/Dockerfile.rechaza; fi
  for k in docx pdf; do as_box podman build --network=none --build-arg BASE_IMAGE="$BASE" -f /var/lib/romax-box/Dockerfile.rechaza --iidfile /var/lib/romax-box/$k.iid /var/lib/romax-box; done
  if [ $DRY = 0 ]; then
    python3 -I -c "import json;print(json.dumps({k:open('/var/lib/romax-box/%s.iid'%k).read().strip() for k in ('txt','docx','pdf','xlsx')}))" > $INTEG/imagenes.json
    log "imagenes listas: $(python3 -I -c "import json;print(' '.join(k+'='+v[:19] for k,v in json.load(open('$INTEG/imagenes.json')).items()))")"
  fi
}

st_firmas(){
  need_root; start_vigilante
  local M; M=$( [ $DRY = 1 ] && echo 99999 || mem )
  [ "$M" -ge $MIN_MEM_CLAMD ] || fail "memoria libre ${M} MiB < ${MIN_MEM_CLAMD}: no se descargan firmas ahora"
  say "--- firmas oficiales (unos 300 MB; usuario clamav; memoria limitada)"
  limited 900 clamav $FRESH_MEM 64 no -- freshclam --datadir=/var/lib/clamav --stdout --no-warnings
  say "--- AppArmor: el perfil de clamd debe permitir las rutas previstas SIN tocarlo (solo se lee)"
  if [ $DRY = 1 ]; then echo "  (lectura) comprueba en $AAPROF que permite 'r' sobre $CLAM_CONF, 'w' sobre $CLAM_SOCK y krw en /var/lib/clamav y /var/log/clamav; registra su modo (enforce/complain)"
  elif [ -r $AAPROF ]; then
    grep -qE "^[[:space:]]*$CLAM_CONF r," $AAPROF && grep -qF '/{,var/}run/clamav/clamd.ctl w,' $AAPROF && grep -qF '/var/lib/clamav/** krw,' $AAPROF && grep -qF '/var/log/clamav/* krw,' $AAPROF \
      && pass "el perfil AppArmor permite las rutas del ensayo" || fail "el perfil AppArmor de clamd NO permite las rutas del ensayo: no se sigue"
    log "perfil AppArmor de clamd: $(grep -F '/usr/sbin/clamd' /sys/kernel/security/apparmor/profiles 2>/dev/null || echo 'no cargado')"
  else log "AVISO: no hay perfil AppArmor de clamd en este sistema (esto solo se puede comprobar en la VPS real)"; fi
}

st_credenciales(){
  need_root
  if [ $DRY = 1 ]; then
    echo "  (lectura) exige $OPERADOR de root con modo 600 y con las claves OPERADOR_REF=$TEST_REF, OPERADOR_API_URL=$API_URL, OPERADOR_ANON_KEY y OPERADOR_SERVICE_KEY (la coloca el propietario; nunca por el chat)"
    echo "  + python3 -I $DRIVER --state $INTEG --operator $OPERADOR claves --online   (rechaza textos de ejemplo, claves cambiadas o de otro proyecto; sin imprimir valores)"
    echo "  + python3 -I $PYSETUP env --ref $TEST_REF --anon-file <clave publica extraida> --dest /etc/romax --state $INTEG --uids <ids> --images-file $INTEG/imagenes.json"
    echo "    genera 5 cuentas ficticias y la clave de firma con 'secrets', escribe /etc/romax/{scanner,worker,box}.env (root, 600) y $INTEG/identidades.json (root, 600); cada archivo contiene solo los secretos de su servicio y se valida con el mismo codigo con que arrancan los servicios; no imprime ningun secreto"; return; fi
  [ -f $OPERADOR ] && [ "$(stat -c '%U %a' $OPERADOR)" = "root 600" ] || fail "falta $OPERADOR o no es de root con modo 600"
  local k; for k in OPERADOR_REF OPERADOR_API_URL OPERADOR_ANON_KEY OPERADOR_SERVICE_KEY; do grep -q "^$k=." $OPERADOR || fail "falta $k en $OPERADOR"; done
  [ "$(grep '^OPERADOR_REF=' $OPERADOR | cut -d= -f2)" = "$TEST_REF" ] || fail "OPERADOR_REF no es el proyecto de pruebas $TEST_REF"
  [ "$(grep '^OPERADOR_API_URL=' $OPERADOR | cut -d= -f2)" = "$API_URL" ] || fail "OPERADOR_API_URL no es $API_URL"
  [ -s $INTEG/imagenes.json ] || fail "ejecuta antes la etapa imagenes"
  python3 -I $DRIVER --state $INTEG --operator $OPERADOR claves --online 2>&1 | tee -a $LOG | sed 's/^/    /'
  [ "${PIPESTATUS[0]}" = 0 ] || fail "operador.env no tiene claves reales del proyecto de pruebas (ver arriba); corrigelas y repite"
  [ ! -e /etc/romax/scanner.env ] || fail "ya hay credenciales en /etc/romax: no se sobrescriben"
  grep '^OPERADOR_ANON_KEY=' $OPERADOR | cut -d= -f2- > $INTEG/anon.pub; chmod 600 $INTEG/anon.pub
  manifest "file /etc/romax/scanner.env"; manifest "file /etc/romax/worker.env"; manifest "file /etc/romax/box.env"; manifest "file $OPERADOR"
  python3 -I $PYSETUP env --ref $TEST_REF --api-url $API_URL --anon-file $INTEG/anon.pub --dest /etc/romax --state $INTEG --images-file $INTEG/imagenes.json ${ROMAX_GUARD_OVERRIDE:+--guard "$ROMAX_GUARD_OVERRIDE"} \
    --uids "scanner=$(id -u $USER_SCAN),worker=$(id -u $USER_WORK),box=$(id -u $USER_BOX),clamd=$(id -u clamav),clamdgid=$(getent group romax-av | cut -d: -f3)" 2>&1 | tee -a $LOG
  rm -f $INTEG/anon.pub
  [ "$(stat -c '%U %a' /etc/romax/scanner.env /etc/romax/worker.env /etc/romax/box.env $INTEG/identidades.json | sort -u)" = "root 600" ] && pass "credenciales: archivos de root con modo 600" || bad "los archivos de credenciales no son root 600"
  [ $RESULT = 0 ] || fail "alguna comprobacion de credenciales fallo"
}

units_up(){  # arranque en orden, esperando a que cada uno este listo
  local u
  x systemctl start romax-clamd.service
  if [ $DRY = 0 ]; then for i in $(seq 1 150); do [ -S $CLAM_SOCK ] && break; systemctl is-active --quiet romax-clamd.service || break; sleep 2; done
    [ -S $CLAM_SOCK ] || { journalctl -k --no-pager --since "-10min" 2>/dev/null | grep 'apparmor="DENIED"' | grep -E 'clamd|clamav' | tail -5 | cut -c1-300 | sed 's/^/    [AppArmor] /' | tee -a $LOG || true
      journalctl -u romax-clamd --no-pager -n 8 2>/dev/null | cut -c1-200 | sed 's/^/    [clamd] /' | tee -a $LOG || true; fail "clamd no abrio su socket"; }
    [ "$(stat -c '%U:%G %a' $CLAM_SOCK)" = "clamav:romax-av 660" ] && pass "socket de clamd clamav:romax-av 660" || bad "socket de clamd con dueno o modo inesperado: $(stat -c '%U:%G %a' $CLAM_SOCK)"; fi
  x systemctl start romax-box-podman.service
  if [ $DRY = 0 ]; then for i in $(seq 1 60); do [ -S /run/romax-box/box.sock ] && break; systemctl is-active --quiet romax-box-podman.service || break; sleep 1; done
    [ -S /run/romax-box/box.sock ] || { journalctl -u romax-box-podman --no-pager -n 10 | cut -c1-200 | sed 's/^/    [box] /' | tee -a $LOG; fail "el lanzador no abrio su socket (si dice 'limits not enforced', los limites no se aplican)"; }; fi
  x systemctl start romax-scan.service
  if [ $DRY = 0 ]; then for i in $(seq 1 60); do [ -S /run/romax-scan/scanner.sock ] && break; systemctl is-active --quiet romax-scan.service || break; sleep 1; done
    [ -S /run/romax-scan/scanner.sock ] || { journalctl -u romax-scan --no-pager -n 10 | cut -c1-200 | sed 's/^/    [scan] /' | tee -a $LOG; fail "el escaner no abrio su socket"; }; fi
  x systemctl start romax-work.service
  if [ $DRY = 0 ]; then sleep 8; for u in $ROMAX_UNITS; do systemctl is-active --quiet $u && pass "$u activo" || { journalctl -u $u --no-pager -n 10 | cut -c1-200 | sed 's/^/    [unidad] /' | tee -a $LOG; bad "$u no esta activo"; }; done; fi
}

st_arrancar(){
  need_root; start_vigilante
  local M; M=$( [ $DRY = 1 ] && echo 99999 || mem )
  [ "$M" -ge $MIN_MEM_CLAMD ] || fail "memoria libre ${M} MiB < ${MIN_MEM_CLAMD}: no se arrancan los servicios ahora"
  [ $DRY = 1 ] || [ -s /etc/romax/worker.env ] || fail "ejecuta antes la etapa credenciales"
  [ $DRY = 1 ] || [ -s $INTEG/world.json ] || fail "ejecuta antes la etapa datos (y el SQL del propietario)"
  say "--- guardia de capacidad con los umbrales actuales (solo lectura)"
  if [ $DRY = 1 ]; then echo "  + python3 -I -c 'capacity_guard.Guard(limits_from_env(<worker.env>)).admit()'"
  else python3 -I -c "import sys;sys.path.insert(0,'$CODE');import capacity_guard as g,integrado_setup as s;env=s.parse(open('/etc/romax/worker.env').read());gd=g.Guard(g.limits_from_env(env));print('admite' if gd.admit() else 'RETIENE', gd.last)"; fi
  say "--- arranque en orden: romax-clamd, romax-box-podman (verifica los limites reales y no arranca si no se aplican), romax-scan, romax-work (si el proyecto no esta marcado o faltan las cuentas, se niegan a arrancar)"
  units_up
  if [ $DRY = 0 ]; then
    log "memoria: $(systemctl show romax-clamd -p MemoryCurrent -p MemoryPeak | tr '\n' ' ') | slice: $(systemctl show $SLICE -p MemoryCurrent | tr '\n' ' ')"
    [ $RESULT = 0 ] || fail "algun servicio no arranco"
  fi
}

st_datos(){
  need_root; [ $DRY = 1 ] || [ -s /etc/romax/worker.env ] || fail "ejecuta antes la etapa credenciales"
  say "--- cuentas ficticias en el proyecto de pruebas, tres archivos ficticios en su Storage, lista de huellas permitidas"
  paso --hashes-file /etc/romax/allowed-hashes.txt preparar
  say "PASO DEL PROPIETARIO DEL PROYECTO DE PRUEBAS: abrir $INTEG/provision.sql (contiene la clave de firma: no copiarlo a otro sitio ni guardarlo) y ejecutarlo en el editor SQL de $TEST_REF (marca el proyecto como de pruebas, guarda la clave de firma y crea las dos empresas ficticias). Despues: etapa arrancar."
}

st_ronda1(){
  need_root; [ $DRY = 1 ] || systemctl is-active --quiet romax-work.service || fail "los servicios no estan arrancados"
  paso base
  say "--- con la compuerta cerrada, ninguna lectura debe aceptarse (aun sin autorizacion)"
  paso solicitar xlsx_a --expect refused
  paso autorizar xlsx_a
  say "PASO DEL PROPIETARIO DEL PROYECTO DE PRUEBAS: ejecutar $INTEG/autorizar-xlsx_a.sql en el editor SQL de $TEST_REF (abre una ventana de 2 h para UN documento). Despues: etapa ronda2."
}

st_ronda2(){
  need_root; [ $DRY = 1 ] || systemctl is-active --quiet romax-work.service || fail "los servicios no estan arrancados"
  say "--- archivo ficticio -> escaneo -> lectura aislada -> propuestas (lo hacen los servicios; aqui se pide y se espera)"
  paso solicitar xlsx_a
  paso esperar xlsx_a --timeout $READ_TIMEOUT
  say "--- revision humana -> analisis -> cotizacion SIMULADA (funciones de la aplicacion, sin navegador)"
  paso revisar xlsx_a
  paso analizar
  paso cotizar
  say "--- aislamiento entre empresas y cuentas de servicio; el documento de la otra empresa (interruptor apagado, sin autorizacion) se rechaza"
  paso solicitar txt_b --expect refused
  paso aislamiento
  paso autorizar txt_a
  if [ $DRY = 0 ]; then
    log "memoria tras la lectura: clamd $(systemctl show romax-clamd -p MemoryPeak | tr '\n' ' ') slice $(systemctl show $SLICE -p MemoryPeak | tr '\n' ' ')"
    journalctl -u romax-scan -u romax-work -u romax-box-podman --no-pager --since "-2h" 2>/dev/null | cut -c1-220 > $STATE/servicios-ronda2.log || true
    [ -z "$(sha256sum $AAPROF /etc/apparmor.d/local/usr.sbin.clamd 2>/dev/null | diff - $STATE/apparmor-clamd.sha256)" ] && pass "el perfil AppArmor de clamd no cambio" || bad "el perfil AppArmor de clamd CAMBIO"
    [ $RESULT = 0 ] || fail "alguna comprobacion fallo"
  fi
  say "PASO DEL PROPIETARIO DEL PROYECTO DE PRUEBAS: ejecutar $INTEG/autorizar-txt_a.sql (segundo documento). Despues: etapa ronda3."
}

st_ronda3(){
  need_root; [ $DRY = 1 ] || systemctl is-active --quiet romax-work.service || fail "los servicios no estan arrancados"
  say "--- fallos forzados, uno detras de otro, con el segundo documento (txt_a)"
  say "(1) guardia: con un umbral imposible de memoria la lectura queda RETENIDA y no se toma ningun trabajo"
  say "(2) antivirus caido (a continuacion, con el mismo documento): sin clamd se detiene tambien el escaner, no se certifica ni se lee nada; al volver, termina"
  if [ $DRY = 1 ]; then
    echo "  + complemento temporal de romax-work (EnvironmentFile adicional con ROMAX_GUARD_MEM_MIN_MIB=1048576), reinicio de romax-work, solicitar txt_a, esperar 60 s (esperado: sigue en cola)"
    echo "  + systemctl stop romax-clamd (systemd detiene tambien romax-scan, que depende de el); quitar el complemento de la guardia y reiniciar romax-work; esperar 90 s (esperado: no termina: scanner_unavailable)"
    echo "  + arrancar romax-clamd (esperar su socket), romax-scan (esperar su socket) y reiniciar romax-work (un reinicio libera los trabajos aparcados); esperar a que termine"
  else
    mkdir -p /etc/systemd/system/romax-work.service.d
    printf 'ROMAX_GUARD_MEM_MIN_MIB=1048576\n' > /etc/romax/guardia-forzada.env; chmod 600 /etc/romax/guardia-forzada.env
    printf '[Service]\nEnvironmentFile=/etc/romax/guardia-forzada.env\n' > /etc/systemd/system/romax-work.service.d/guardia.conf; manifest "file /etc/systemd/system/romax-work.service.d/guardia.conf"
    systemctl daemon-reload; systemctl restart romax-work.service; sleep 5
    paso solicitar txt_a
    sleep 60
    local st; st=$(driver estado txt_a 2>/dev/null | awk '$1=="txt_a"{print $2}' | tail -1)
    case "$st" in queued|pending) pass "guardia: el trabajo sigue en cola mientras el servidor 'no tiene memoria' ($st)";; *) bad "guardia: el trabajo no quedo retenido (estado: ${st:-desconocido})";; esac
    journalctl -u romax-work --no-pager --since "-2min" | grep -q '"guard": "held"' && pass "guardia: el servicio lo registro (guard held)" || bad "guardia: no hay registro de 'guard held'"
    systemctl stop romax-clamd.service
    rm -f /etc/systemd/system/romax-work.service.d/guardia.conf /etc/romax/guardia-forzada.env; systemctl daemon-reload; systemctl restart romax-work.service
    sleep 90
    local st2; st2=$(driver estado txt_a 2>/dev/null | awk '$1=="txt_a"{print $2}' | tail -1)
    systemctl is-active --quiet romax-scan.service && bad "antivirus caido: el escaner sigue activo" || pass "antivirus caido: el escaner se detuvo con el (fail closed)"
    case "$st2" in succeeded|partial) bad "antivirus caido: la lectura TERMINO sin antivirus ($st2)";; *) pass "antivirus caido: la lectura no termina (estado: ${st2:-desconocido})";; esac
    systemctl start romax-clamd.service; for i in $(seq 1 150); do [ -S $CLAM_SOCK ] && break; sleep 2; done
    systemctl start romax-scan.service; for i in $(seq 1 60); do [ -S /run/romax-scan/scanner.sock ] && break; sleep 1; done
    systemctl restart romax-work.service
  fi
  paso esperar txt_a --timeout $READ_TIMEOUT
  if [ $DRY = 0 ]; then
    say "(3) comprobaciones del sistema: ningun contenedor del lector queda, el socket de Docker no se toco, ningun secreto en los registros"
    local left; left=$(as_box podman ps -a --format '{{.Names}}' 2>/dev/null || true); [ -z "$left" ] && pass "sin contenedores restantes" || bad "quedan contenedores: $left"
    id -nG $USER_BOX | grep -qw docker && bad "romax-box pertenece al grupo docker" || pass "romax-box no esta en el grupo docker"
    local leaks=0 v
    for v in $(python3 -I -c "import json;d=json.load(open('$INTEG/identidades.json'));print(' '.join([d['signing_key']]+[d[k]['password'] for k in ('scanner','worker','reader','owner_a','owner_b')]))"); do
      { journalctl -u 'romax-*' --no-pager 2>/dev/null; cat $LOG $STATE/*.log 2>/dev/null; } | grep -qF -- "$v" && leaks=$((leaks+1)) || true; done
    [ $leaks = 0 ] && pass "ningun secreto aparece en los registros" || bad "$leaks secretos aparecen en los registros"
    for u in $ROMAX_UNITS; do systemctl is-active --quiet $u && pass "$u sigue activo" || bad "$u se detuvo"; done
    [ $RESULT = 0 ] || fail "alguna comprobacion fallo"
  fi
  say "Ensayo funcional terminado. Siguiente: detener, revertir, verificar (y, si el propietario quiere, retirar el proyecto de pruebas desde su panel)."
}

st_detener(){  # idempotente; solo unidades de ROMAX
  need_root
  x systemctl stop romax-vigilante.service || true
  for u in romax-work.service romax-scan.service romax-box-podman.service romax-clamd.service; do x systemctl stop $u || true; done
  x systemctl stop $SLICE || true
  if [ $DRY = 0 ]; then log "detenido; unidades romax activas: $(systemctl list-units --no-legend 'romax*' | wc -l); procesos de usuarios romax: $(pgrep -u $USER_BOX,$USER_SCAN,$USER_WORK -c || true)"; fi
}

st_revertir(){
  need_root; st_detener
  local ev=$STATE/retirada
  if [ $DRY = 1 ]; then
    echo "  (cuentas de prueba) si existe $OPERADOR: python3 $DRIVER limpiar  -> borra las 5 cuentas ficticias del proyecto de PRUEBAS por su API (lo demas del proyecto de pruebas lo retira su propietario)"
    echo "  (evidencia) guarda en $ev: lo creado antes de revertir, la lista de archivos de cada paquete (dpkg -L) y la simulacion de purge; BORRA los secretos de $INTEG (identidades.json, provision.sql, autorizar-*.sql) y /etc/romax/*.env; conserva world.json, jobs.json y los registros"
    echo "  (lectura) exige: cada paquete a purgar esta en el manifiesto, NO estaba en paquetes-antes.txt, ningun paquete ajeno depende de el, y ningun proceso ajeno a romax.slice lo usa"
    echo "  (lectura) apt-get -s purge <manifiesto>: se aborta si la simulacion eliminaria CUALQUIER paquete que no sea del manifiesto"
    echo "  (lectura) Podman de root: antes de purgar comprueba que no tiene contenedores, imagenes, volumenes ni pods (si los tiene, /var/lib/containers NO se borra)"
    echo "  + quita unidades romax-*.service y sus complementos, desenmascara las de podman/clamav, borra usuarios $USERS y grupos $GROUPS_ROMAX (solo si estan en el manifiesto), y retira las carpetas con pruebas de propiedad"
  else
    [ -s $MAN ] || fail "no hay manifiesto: no se borra nada"
    mkdir -p $ev
    if [ -r $OPERADOR ] && [ -s $INTEG/world.json ]; then log "cuentas de prueba: $(python3 -I $DRIVER --state $INTEG --operator $OPERADOR limpiar 2>&1 | grep -c deleted) borradas"; fi
    { echo "# creado antes de revertir ($(date -u +%FT%TZ))"; cat $MAN; echo "# usuarios"; getent passwd $USERS clamav || true; getent group $GROUPS_ROMAX || true
      echo "# unidades podman/clamav/romax"; systemctl list-unit-files --no-legend 'podman*' 'clamav*' 'romax*' 2>/dev/null || true
      for d in /opt/romax /etc/romax /var/lib/romax-box /run/romax-box-xdg /etc/clamav /var/lib/clamav /var/log/clamav /run/clamav /etc/containers /var/lib/containers; do
        echo "# $d"; if [ -e $d ]; then du -sk $d | cut -f1; stat -c 'dueno=%U:%G modo=%a nacimiento=%W' $d; else echo "(no existe)"; fi; done; } > $ev/creado-antes-de-revertir.txt
    # secretos: fuera ya, antes de nada (las credenciales de prueba no se conservan en ningun sitio)
    rm -f $INTEG/identidades.json $INTEG/provision.sql $INTEG/autorizar-*.sql /etc/romax/scanner.env /etc/romax/worker.env /etc/romax/box.env
    log "secretos borrados: identidades, SQL de provision y autorizaciones, y los .env de los servicios"
    local P p2=""; P=$(awk '/^pkg /{print $2}' $MAN | tr '\n' ' ')
    for p in $P; do dpkg -s $p >/dev/null 2>&1 && p2="$p2 $p"; done; P=${p2# }
    for p in $P; do grep -qx "$p" $STATE/paquetes-antes.txt && fail "el paquete $p ya estaba antes del ensayo: no se purga"; done
    if [ -n "$P" ]; then
      local rd pid; for p in $P; do
        rd=$(apt-cache rdepends --installed --no-recommends --no-suggests --no-conflicts --no-breaks --no-replaces --no-enhances $p 2>/dev/null | tail -n +3 | sed 's/^[ |]*//' | grep -vxF -f <(echo $P | tr ' ' '\n' | sed 's/:.*//') || true)
        [ -z "$rd" ] || fail "el paquete $p lo necesitan otros paquetes instalados ($(echo $rd)): no se purga"
      done
      for pid in $(pgrep -x 'podman|conmon|crun|clamd|freshclam' || true); do
        grep -q "romax" /proc/$pid/cgroup 2>/dev/null || fail "el proceso $pid ($(cat /proc/$pid/comm)) no es de romax.slice: alguien mas usa estos programas"
      done
      for p in $P; do dpkg -L $p > $ev/paquete-$p.archivos 2>/dev/null || true; done
      local extra; apt-get -s purge $P > $ev/simulacion-purge.txt 2>&1
      extra=$(awk '/^Remv/{print $2}' $ev/simulacion-purge.txt | sed 's/:.*//' | grep -vxF -f <(echo $P | tr ' ' '\n' | sed 's/:.*//') || true)
      [ -z "$extra" ] || fail "purgar eliminaria paquetes que NO son del ensayo: $extra"
      if command -v podman >/dev/null 2>&1 && [ -d /var/lib/containers ]; then
        local n; n=$( { podman ps -a -q || echo error; podman images -q || echo error; podman volume ls -q || echo error; podman pod ls -q || echo error; } 2>/dev/null | wc -l )
        if [ "$n" = 0 ]; then echo si > $STATE/podman-root-vacio; else echo "no ($n elementos)" > $STATE/podman-root-vacio; fi
        log "Podman de root: $n contenedores/imagenes/volumenes/pods en /var/lib/containers"
      fi
    fi
  fi
  x nice -n 19 apt-get purge -y $( [ $DRY = 1 ] && echo '<paquetes del manifiesto>' || echo "$P" )
  for u in $CLAM_UNITS $PODMAN_UNITS; do x systemctl unmask "$u"; done
  [ $DRY = 1 ] || systemctl reset-failed $PODMAN_UNITS $CLAM_UNITS $ROMAX_UNITS 2>/dev/null || true
  for u in $ROMAX_UNITS; do x rm -f /etc/systemd/system/$u; done
  x rm -rf /etc/systemd/system/romax-clamd.service.d /etc/systemd/system/romax-box-podman.service.d /etc/systemd/system/romax-scan.service.d /etc/systemd/system/romax-work.service.d
  x usermod --del-subuids $SUBID_RANGE --del-subgids $SUBID_RANGE $USER_BOX || true
  for u in $USERS; do x userdel $u || true; done
  for g in $GROUPS_ROMAX; do x groupdel $g || true; done
  for d in /opt/romax /etc/romax /var/lib/romax-box /run/romax-box-xdg /run/clamav /var/lib/clamav /var/log/clamav; do retirar $d; done
  retirar /var/lib/containers vacio-de-podman
  x rmdir /etc/clamav /etc/containers 2>/dev/null || true
  x rm -f /etc/systemd/system/$SLICE
  x systemctl daemon-reload
  if [ $DRY = 0 ]; then
    [ $RESULT = 0 ] || log "AVISO: la reversion dejo algo sin borrar porque no pudo demostrar que era solo del ensayo (ver FALLA arriba)"
    log "revertido; registro, instantaneas y evidencia de lo retirado quedan en $STATE y $ev"; mv $MAN $MAN.revertido-$(date +%s)
    exit $RESULT
  fi
}

st_verificar(){
  need_root
  if [ $DRY = 1 ]; then echo "  (lectura) compara paquetes, passwd, group, subuid, subgid y listados con las instantaneas; comprueba que no queda ninguna unidad romax-* ni secretos; ejecuta sanidad comparar antes/despues"; return; fi
  dpkg -l | awk '/^ii/{print $2}' | sort | diff -q - $STATE/paquetes-antes.txt >/dev/null && pass "paquetes identicos a antes" || bad "los paquetes difieren de antes"
  dpkg-query -W -f='${Package} ${Version}\n' | sort | diff -q - $STATE/versiones-antes.txt >/dev/null && pass "versiones identicas a antes" || bad "alguna version difiere de antes"
  for f in passwd group subuid subgid; do diff -q /etc/$f $STATE/$f.antes >/dev/null && pass "/etc/$f identico" || { bad "/etc/$f difiere:"; diff /etc/$f $STATE/$f.antes | head -5; }; done
  listados | sort | diff - $STATE/listado-antes.txt >/dev/null && pass "carpetas del sistema identicas" || { bad "listados difieren:"; listados | sort | diff - $STATE/listado-antes.txt | head -10; }
  [ -e /run/adduser ] && [ ! -e $STATE/adduser-antes ] && log "AVISO: existe /run/adduser (cerrojo vacio de la herramienta adduser; vive en tmpfs; no se borra por no ser del ensayo)"
  systemctl --failed --no-legend | awk '{print $2}' | sort | diff -q - $STATE/fallidas-antes.txt >/dev/null && pass "mismas unidades fallidas que antes" || { bad "las unidades fallidas difieren de antes:"; systemctl --failed --no-legend | awk '{print $2}' | sort | diff - $STATE/fallidas-antes.txt | head -5; }
  { aa_estado; sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null || true; } | diff -q - $STATE/apparmor-antes.txt >/dev/null && pass "AppArmor: mismos perfiles cargados y mismo sysctl que antes" || { bad "AppArmor difiere de antes:"; { aa_estado; sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null || true; } | diff - $STATE/apparmor-antes.txt | head -6; }
  for u in $PODMAN_UNITS $CLAM_UNITS $ROMAX_UNITS; do [ -e /etc/systemd/system/$u ] && bad "queda /etc/systemd/system/$u"; done
  for f in $INTEG/identidades.json $INTEG/provision.sql /etc/romax; do [ -e $f ] && bad "queda $f"; done
  bash $SANIDAD instantanea > $STATE/sanidad-despues.txt
  bash $SANIDAD comparar $STATE/sanidad-antes.txt $STATE/sanidad-despues.txt && pass "los demas servicios siguen sanos" || bad "la sanidad de otros servicios cambio"
  exit $RESULT
}

case "$STAGE" in
  vigilante-archivo) write_vigilante ;;
  previo|instalar|imagenes|firmas|credenciales|arrancar|datos|ronda1|ronda2|ronda3|detener|revertir|verificar) st_$STAGE ;;
  *) echo "uso: $0 [ver] {previo|instalar|imagenes|firmas|credenciales|arrancar|datos|ronda1|ronda2|ronda3|detener|revertir|verificar}"; exit 2 ;;
esac
