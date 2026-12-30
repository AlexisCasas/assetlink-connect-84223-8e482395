# ROMAX — ensayo integrado (borrador; nada de esto está ejecutado en la VPS ni en Supabase)

Objetivo: recorrer con **datos ficticios** el camino completo — archivo → escaneo antivirus → lectura aislada → propuestas →
revisión humana → análisis → cotización **simulada** — con los tres servicios de ROMAX en la VPS (como tercer proyecto
separado) y la base y el almacenamiento en un proyecto **de pruebas** de Supabase. No se usa Gmail real, ni el adjunto real de
UTP, ni ningún proveedor de IA (el asistente sigue con el proveedor simulado), ni se envía ninguna cotización.

## Qué prueba y qué no

| Prueba | Cómo |
|---|---|
| Servicios, usuarios Linux, sockets, antivirus, Podman, límites, guardia | Script `scripts/romax/ensayo-integrado.sh` en la VPS |
| Revisión, análisis y cotización | **Funciones de la aplicación** (las RPC que llama la web) con la sesión de una persona de prueba, desde `scripts/qa/romax_integrado_driver.py` |
| **Navegador / web en Vercel** | **Fuera de este ensayo.** Haría falta un entorno Preview apuntando al proyecto de pruebas; no se toca Vercel. Opcional después: compilar la web en local contra el proyecto de pruebas |
| Lectores PDF y DOCX | Fuera: en la VPS esas dos imágenes se construyen como "rechaza todo". Se prueban en CI |
| Carga sostenida, concurrencia, red real a gran escala | No se prueban |

## Piezas

- `scripts/romax/ensayo-integrado.sh` — etapas `previo instalar imagenes firmas credenciales datos arrancar ronda1 ronda2 ronda3 detener revertir verificar`; `ver <etapa>` imprime lo que haría sin ejecutar nada.
- `workers/romax-extraction/integrado_setup.py` — genera cuentas ficticias, clave de firma y los tres `.env` (root, modo 600) validados con el mismo código con que arrancan los servicios; genera los SQL para el propietario. Rechaza producción, claves `service_role` y secretos ajenos a cada servicio.
- `scripts/qa/romax_integrado_driver.py` — conductor por HTTP (solo PASS/FAIL, sin secretos en pantalla).
- `scripts/qa/romax_integrado_sandbox.py` — base desechable en Docker con las 157 migraciones (`up`, `effects`, `down`).

## Pasos que son del propietario del proyecto de pruebas (nunca por chat)

1. Aplicar las migraciones al proyecto de pruebas desde su propia terminal (`supabase link` al proyecto de **pruebas** y `supabase db push`; la contraseña de la base la escribe él). Después ejecutar las consultas de `EFFECTS` (en `romax_integrado_sandbox.py`) y compararlas con el informe del entorno desechable.
2. Colocar en la VPS `/etc/romax/operador.env` (root, 600) con `OPERADOR_REF`, `OPERADOR_API_URL`, `OPERADOR_ANON_KEY`, `OPERADOR_SERVICE_KEY` del proyecto de pruebas. Los servicios nunca lo ven (no son variables `ROMAX_*`).
3. Pegar en el editor SQL del proyecto de pruebas `provision.sql` (tras `datos`), `autorizar-xlsx_a.sql` (tras `ronda1`) y `autorizar-txt_a.sql` (tras `ronda2`). Cada autorización abre una ventana de 2 h para **un** documento.

## Guardia de capacidad — umbrales PROVISIONALES

cpu_psi ≤ 50, steal ≤ 25, memoria disponible ≥ 3000 MiB (reanuda al 80 % durante 3 muestras). Salen de 24 de las 48 horas de medición; **no son definitivos** y se recalibran con la medición completa. En el ensayo de la VPS se pueden cambiar sin tocar código (`integrado_setup.py env --guard`).

## Paradas del vigilante (solo detiene `romax.slice`)

memoria < 2500 MiB, presión CPU > 60, steal > 30 (dos lecturas seguidas de 5 s), disco < 6 GB, datos de ROMAX por encima del límite, contenedor ajeno no sano, `DENIED` de AppArmor de ROMAX, o 3 h.

## Reversión

`detener` → `revertir` (borra las 5 cuentas ficticias del proyecto de pruebas por su API, los secretos y los `.env`; purga solo los paquetes del manifiesto tras comprobar propiedad; borra carpetas solo si se demuestra que nacieron en el ensayo) → `verificar` (paquetes, versiones, passwd/group/subuid/subgid, listados, unidades fallidas, AppArmor y sondas de los demás servicios, idénticos a antes). Restos previstos: `/var/lib/romax-install` (evidencia), `/root/romax-ensayo`, y en el proyecto de pruebas migraciones, datos ficticios, objetos de Storage y 2 tareas `pg_cron` internas de alertas.

## Ensayo en entorno desechable (Ubuntu 24.04 con systemd + base con las 157 migraciones)

Recorrido completo sin errores: instalación, imágenes, firmas, credenciales, datos, arranque, ronda 1 (compuerta cerrada rechaza), ronda 2 (XLSX → parcial con hoja oculta, 4 propuestas, revisión, análisis, cotización simulada, aislamiento entre empresas), ronda 3 (guardia retiene; clamd caído detiene también al escáner y la lectura no termina; al volver termina; sin contenedores sobrantes, sin grupo docker, ningún secreto en registros), reversión y verificación idénticas.
Hallazgos corregidos por el ensayo: `Group=romax-link` en `romax-box-podman.service` impide el `newuidmap` de Podman sin privilegios (ahora grupo primario `romax-box` + `ExecStartPost` que da el directorio del socket a `romax-link`); `git archive` en Windows convertía a CRLF; `python3 -I` no añade la carpeta del script; el orden `datos` antes de `arrancar`.
Otros avisos: `host_setup.sh` es solo para Docker; `romax-work.service` espera `romax-box.service` (no la variante podman), por eso el script fija el orden; la compuerta documental y el interruptor impiden cualquier lectura sin autorización escrita.
No se pudo probar en el entorno desechable: AppArmor real de la VPS (se comprueba al ejecutar), red real a Supabase Cloud, límites de CPU del steal de la VPS.

## Costura Gmail → lectura, y claves del operador (2026-12-29)

- `supabase/tests/romax_gmail_to_reading_seam.test.sql` (18 comprobaciones): lleva un adjunto por el camino real de Gmail
  (`romax_claim_attachment_downloads` → objeto → `romax_finish_attachment_download`), no por INSERT directos, y sigue
  con la solicitud del propietario. Comprueba que solo el propietario pide, que la otra organización no alcanza el
  archivo ni el trabajo, que el trabajo queda ligado a intento, hash, tamaño, tipo y solicitante, que el escáner recibe
  exactamente ese objeto (y es rechazado si el tamaño guardado cambió) y que el worker no toma el trabajo sin constancia limpia.
- Incidente de la EC2: `credenciales` aceptaba cualquier texto en `OPERADOR_ANON_KEY`/`OPERADOR_SERVICE_KEY` (pasó con los
  textos de ejemplo y `datos` falló con 401). Ahora `credenciales` ejecuta `romax_integrado_driver.py claves --online`: exige
  claves reales de Supabase, con el rol correcto, del proyecto de pruebas, distintas entre sí, y dos GET de solo lectura
  que el proyecto debe aceptar (200). Nunca imprime un valor.
