# PR #215 — preflight de publicación (18/12/2026)

Solo lectura en producción. Sin datos de clientes ni de correos.

## Veredicto

**PASS para publicar #215** (sede sugerida y mensaje del 403), con autorización expresa.
Quedan abiertos, sin bloquearlo: la causa del 403 (no confirmada) y la hora de recepción del correo con error.
La relectura de Gmail y el piloto de creación automática no se tocan.

## Publicación ejecutada (18/12, autorizada)

- Migración aplicada en Cloud como `20261218150519 romax_site_explicit_evidence`, con comprobación de huella antes y después en la misma transacción. Huella instalada `6e2b7ed6…`, permisos sin cambios.
- Solicitudes, revisiones, clientes, sedes, contactos y contactos por sede: recuento y huella idénticos antes y después.
- Fusión con commit de merge por git `4303058f954cb266deac470c32a8f7f305eb4695` (GitHub marca el PR como fusionado; quedó etiquetado como borrador).
- Producción: `dpl_7yK4Lg7mAwxkavSg4VV9kPBKvr8L`, READY, `one-facility.vercel.app`. Anterior: `dpl_9p6dxHwVYNxtAQp8ajXr955Mc29z`.
- Humo sin sesión: correcto.
- Con sesión de owner (solo lectura): la propuesta antigua con sede heredada muestra el aviso, Confirmar deshabilitado y sin errores de consola; solicitudes y revisiones sin cambios.
- **Sincronización posterior:** ejecución de las 15:30 UTC correcta, sin hueco ni mensajes nuevos; piloto detenido y acciones automáticas apagadas (comprobado 15:32 UTC).
- Sin rollback.

Las secciones siguientes describen el estado previo a publicar.

## Estado

| Dato | Valor |
|---|---|
| Head | `14f52b02e8b426b187bef5152d0b2740f35c6ef1` (sobre `e31fbee` solo añade la prueba integral) |
| Base `productization/mvp` | `38ba0d64e07db5be8ee4931fe49703caa85631c7` |
| Estado | abierto, borrador, sin conflictos |
| Checks del head | 20 de 20 correctos |
| Migración | `20261218140344_romax_site_explicit_evidence.sql` |

## Compatibilidad con Cloud

- `romax_identity_private.identify(uuid,uuid,boolean)` en producción: huella MD5 del cuerpo `70d1bd16feb9db457f58c75dc946b3e8`, igual a la de la migración `20261213000000`.
- Huella esperada después: `6e2b7ed62f8a5cc43074737987dfdb5b`. La del script de reversión es `70d1bd16…`.
- `security definer`, `search_path=""`, propietario `postgres`, permisos `{postgres=X/postgres}`: `create or replace` los conserva.
- La única diferencia de la función: ya no toma la sede del contacto cuando el asunto y el extracto no nombran ninguna.
- Todas las consultas de la función siguen filtradas por la organización. No modifica filas, tablas ni permisos.
- Efecto derivado: un contacto con sede única heredada no se propone si el texto no nombra esa sede (1 de 171 contactos activos).

## Propuestas ya guardadas

La migración no las cambia. La pantalla nueva avisa cuando la sede propuesta no tiene evidencia en el texto y exige marcar la revisión antes de confirmar.
Después de la migración, una persona autorizada (owner, admin, manager, quote_manager) puede pulsar **Volver a identificar** en una solicitud no confirmada: eso recalcula y guarda la propuesta de esa solicitud. No hay recálculo automático.
Las asociaciones confirmadas no se recalculan.

## Mecanismo de despliegue

- **Fusionar no despliega.** `vercel.json` tiene `git.deploymentEnabled["productization/mvp"] = false`.
- El despliegue productivo de #214 se creó con una llamada de agente (Vercel MCP) 11 s después del merge; no lo disparó Git.
- Producción actual: `dpl_9p6dxHwVYNxtAQp8ajXr955Mc29z` (commit `38ba0d6`), marcado como candidato de rollback.
- **No promover el Preview del PR:** las banderas `VITE_ROMAX_*` de identificación, alertas y evaluación existen solo en Production; hay que compilar un despliegue con destino Production.
- El Preview usa el mismo Supabase de producción: no guardar nada desde él.

## Orden de publicación

1. Comprobar head, base, checks, huella `70d1bd16…` y despliegue actual. Si algo difiere, parar.
2. Anotar en solo lectura el recuento de solicitudes por `match_status` y de vínculos cliente/sede/contacto.
3. Aplicar **solo** esta migración (nunca `supabase db push`: hay otras dos migraciones sin aplicar en el repositorio).
4. Verificar huella `6e2b7ed6…`, permisos y recuentos sin cambios.
5. Marcar el PR como listo y fusionar.
6. Crear el despliegue Production desde el commit de merge; verificar `READY`, commit y dominio `one-facility.vercel.app`.
7. QA sin escribir: abrir la aplicación, la lista y una solicitud con propuesta heredada; comprobar el aviso y que Confirmar esté deshabilitado. No pulsar Confirmar, Volver a identificar ni Releer. Comprobar que la siguiente sincronización termina bien.

## Fallos y reversión

| Situación | Efecto | Acción |
|---|---|---|
| Migración aplicada, despliegue falla | Sigue la pantalla actual, compatible con la función nueva (misma firma y formato; la sede puede venir vacía) | Reintentar el despliegue o revertir la función |
| Despliegue bien, QA de pantalla falla | La función no depende de la pantalla | Instant Rollback a `dpl_9p6…`; la migración puede quedarse |
| Falla la regla de sede | — | Ejecutar la reversión de la función |
| Falla todo | — | Rollback del frontend y después de la función |

- Reversión de la función: `supabase/qa/id-01/rollback-site-evidence.sql` (rama del PR). Con `psql` se ejecuta tal cual; por el editor SQL o el conector hay que quitar la línea `\set ON_ERROR_STOP on`.
- Las solicitudes identificadas mientras la regla nueva estuvo activa conservan su resultado (sin sede inferida).
- Tras un Instant Rollback, Vercel deja de asignar dominios automáticamente hasta promover un despliegue. En plan Hobby solo se puede volver al inmediatamente anterior.
- Si se revierte, devolver también la rama con un PR de revert.

## Error 403 de «Releer hilo Gmail»

Causas de 403 alcanzables en la función desplegada (v46, fijada al commit `9e4afc38`):

| Causa | Evidencia |
|---|---|
| Origen no autorizado | Descartada: sonda sin credenciales con el origen de la aplicación responde 401 `Sesión requerida`; con otro origen, 403 |
| Organización distinta o usuario no owner | Improbable: `status` responde 200 en la misma pantalla y pasa los mismos controles |
| Acción no permitida | No aplica: el punto de entrada productivo no restringe acciones |
| `ROMAX_GMAIL_ENRICHMENT_ENABLED` distinto de `true` | **Hipótesis principal, no confirmada** |
| Perfil Gmail distinto del buzón configurado | Improbable: la sincronización funciona con esa conexión |

No se localizó el 403 en los registros consultados (15–18/12).

### Huellas de secretos

La API de gestión devuelve `name` y `value`; la CLI muestra ese `value` en la columna DIGEST, sin calcularlo. No se encontró documentado el algoritmo para secretos de Edge Functions (la CLI usa HMAC-SHA256 con la referencia del proyecto para otra clase de secretos). Antes de interpretar una huella, identificar el método con un valor público conocido, `ROMAX_GMAIL_APP_ORIGIN` = `https://one-facility.vercel.app`:

| Método | Huella del origen empieza por | `true` empieza por |
|---|---|---|
| SHA-256 simple | `f198966f02bc84c6` | `b5bea41b6c623f7c` |
| HMAC-SHA256 (clave: referencia del proyecto) | `f2fef6ea8898434f` | `69fd3de4e183f462` |

Si el origen no coincide con ninguna, la huella no sirve para identificar el valor.

### Antes de habilitar la relectura

1. Confirmar la causa (huella verificada, o el mensaje exacto tras publicar #215).
2. Autorización separada para fijar la bandera. Habilita leer bajo demanda el hilo desde Gmail (owner) y guardar una revisión confirmada; no llama a Gemini.
3. Pruebas sintéticas de la función (incluidas en CI).
4. Autorización para una única relectura real sobre la solicitud que se elija, sin guardar.
5. Reversión: quitar la bandera.

## Correo con error definitivo (14/12, hora de Lima)

| Hora | Hecho registrado |
|---|---|
| 15:30:09 | Entra en la cola |
| 15:30:21 | Primer fallo (`internal`) |
| 16:00, 16:30, 17:00 | Reintentos 2 a 4 |
| 17:30:10 | Quinto fallo: estado `dead` y alerta `retries_exhausted` |

- Las 15:30 son el **registro**, no el correo. El fallo definitivo fue a las 17:30.
- No hay hora de recepción guardada: las 15:10 no se pueden confirmar. Es compatible (la sincronización anterior fue a las 15:00).
- No hay consumo de IA asociado: falló antes de llamar al proveedor. No se leyó Gmail ni se reprocesó.

## Prueba integral (PASS, 15 comprobaciones)

Job `site-e2e` (workflow ROMAX ID-01): base Supabase local nueva en GitHub Actions con todas las migraciones, Auth, API, RPC y la aplicación en Chromium. Solo datos inventados; las direcciones se validan como locales y no hubo peticiones a Cloud.

1. La reversión restaura la función instalada hoy en producción.
2. Con la regla anterior se reproduce el fallo: pedido de Piura propuesto con Lima Norte.
3. La migración cambia solo la función, con los mismos permisos y sin tocar registros.
4. Sin sede explícita no se propone Lima Norte (contacto por sedes y contacto heredado).
5. Nombre o código explícito propone la sede correcta.
6. owner, admin, manager y quote_manager permitidos; technician, anónimo y otra organización denegados.
7. La asociación confirmada no cambia.
8. Propuesta antigua: aviso, Confirmar deshabilitado y abrirla no escribe.
9. Volver a identificar guarda solo la nueva propuesta de esa solicitud, sin vínculos.
10. Corregir no precarga sede ni contacto y la corrección persiste al recargar.
11. Confirmar exige la casilla y persiste al recargar.
12. La confirmada no ofrece volver a identificar.
13. 403 simulados (desactivada, sin acceso, desconocido): mensajes claros, sin texto del servidor ni escrituras.
14. Sin peticiones a Cloud ni errores de página.
15. Reversión y reaplicación sobre datos usados: función restaurada y ningún registro modificado.

No se encontraron fallos en el producto.

## Limitaciones

- La función Edge de Gmail se simula; la relectura real sigue sin resolverse.
- Interfaz con el servidor de desarrollo de Vite y solo la bandera de identificación; la compilación de producción la cubre otro job.
- La base de prueba aplica además las migraciones de prioridad y responsable, que Cloud no tiene.
- Una sede nombrada en la firma incluida en el extracto cuenta como evidencia de texto.
- Las capturas quedan como artefacto del job (requiere sesión de GitHub); no se revisaron.
- Falta la comprobación en producción posterior al despliegue.

## Comprobación de Cloud (18/12, solo lectura)

Función con huella `70d1bd16…`, mismos permisos, última migración `20261214190158`.

## Riesgos

- Los agentes pueden desplegar a producción con el conector de Vercel aunque Git no lo haga: la autorización debe nombrar el despliegue.
- El Preview comparte la base de datos de producción.
- La causa interna del error `internal` del correo sigue sin diagnosticar.
