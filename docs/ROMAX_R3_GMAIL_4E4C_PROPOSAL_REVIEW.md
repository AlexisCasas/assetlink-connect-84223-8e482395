# R3-GMAIL.4E.4C — evaluación inicial (implementación pendiente)

Estado: **NO-GO**. Este documento registra una inspección inicial; no se ha implementado ni validado 4E.4C. No habilitar el flag ni aplicar migraciones Cloud.

## Base y evidencia

- Rama base `feature/romax-r3-gmail-4e4ab`, HEAD `c77e2e24e45f32c072ac55439069abe4926c9907`; PR #132–#149 abiertos al momento de la consulta.
- [CI de la base](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/46193354393): éxito en el HEAD indicado. No es evidencia de 4E.4C.
- Pruebas frontend acumuladas de la base: 31 aprobadas, mediante `node --experimental-strip-types --test` sobre las suites Gmail, SOL.1, SOL.2, 4D y 4E.4AB.
- Cloud OneFacility: consulta de migraciones y catálogo en modo lectura; no existen RPC `romax_extract%` en el catálogo consultado. La extracción de esta rama no es compatible con el esquema Cloud actual. No activar el flag.
- Asesor Cloud: hallazgos preexistentes incluyen funciones `SECURITY DEFINER` ejecutables por usuarios autenticados y protección de contraseñas filtradas desactivada. No se evaluó cada hallazgo individualmente ni se cambió configuración.

## Arquitectura y puntos por resolver

La fundación 4E.1 ya dispone de jobs, runs, evidencias, candidatos, eventos append-only y recibos idempotentes con RLS y sin DML directo. La lectura de candidatos obtiene la última revisión. `romax_extract_private.review` serializa transiciones, valida ámbito, usa versión esperada y recibos; su wrapper actual es exclusivo de `service_role` y recibe un actor como argumento. El flujo de navegador requiere un límite autenticado que derive el actor en el servidor. Los eventos existentes no almacenan justificación ni identificador de operación; el contrato tampoco presenta historial ni contadores globales. La extensión debe preservar los eventos existentes, no permitir que la ruta anterior evada las nuevas garantías y comprobar el documento y generación de forma inequívoca.

La interfaz 4E.4AB es de consulta paginada, conserva evidencia literal y muestra la revisión actual. No tiene acciones, historial ni contadores globales. Las propuestas se validan con `validate_proposal`; no hay incorporación al análisis técnico en este incremento.

## Pendientes

Implementar y probar migración, contrato autenticado, interfaz, historial, justificaciones, idempotencia, concurrencia y escenarios C01–C25; actualizar workflow y ejecutar sus cuatro jobs en el HEAD del PR. La máquina local no dispone de Docker ni CLI instalada globalmente; el CI aislado puede suministrar la validación de PostgreSQL y sandbox. La CLI ejecutada con `npx` generó un nombre de migración anterior a la migración 4E.4AB por diferencia de reloj; se eliminó el archivo vacío y debe asegurarse orden posterior antes de generar el cambio real.

No se creó PR ni Preview, no se hizo merge ni se modificaron Cloud, producción, secretos o documentos reales. Permanecen pendientes ClamAV, validación profunda, reconciliación de huérfanos, recuperación de leases, alojamiento seguro del motor y activación real. 4E.4D continúa fuera de alcance.

## Implementación candidata — PR #150

La migración `20261128224733_romax_r3_gmail_4e4c_proposal_review.sql` amplía los eventos existentes con justificación y operación, conservando nulos para eventos históricos. El wrapper público `romax_extract_review_human` es SECURITY INVOKER; la función privada deriva el actor de `auth.uid()`, valida membresía y organización, vincula documento, generación, ejecución y candidato, valida el contrato de propuesta y usa el mismo bloqueo, control de revisión y recibos. La justificación participa en el hash idempotente y en el no-op. Las concesiones de la antigua escritura de servicio se revocan para impedir una vía sin justificación. La reconsideración explícita crea una nueva versión; una operación idéntica con versión vigente puede ser no-op. Los originales y evidencias no se modifican.

`romax_extract_review_summary` cuenta por ejecución completa; `romax_extract_review_history` pagina por revisión y devuelve actor, decisión, corrección, justificación, fecha y operación. La interfaz agrega aceptación explícita del original, corrección, rechazo, evidencia, confirmación de resultado parcial, historial, contadores, reintento con el mismo identificador y mensajes de conflicto. No escribe el análisis técnico. El flag existente sigue exigiendo el literal `true` y no se cambia en configuración.

Validación local: 33 pruebas acumuladas inicialmente y una prueba adicional del flag; ESLint y build Vite aprobados. TypeScript informa los mismos tres errores preexistentes de `src/pages/Index.tsx`, sin diagnósticos nuevos. La suite pgTAP amplía el fixture sintético y el workflow incluye una prueba con dos sesiones PostgreSQL. Los resultados de CI del HEAD deben verificarse antes de cerrar; esta sección no constituye una aprobación funcional.

El CI de 4E.3C [46193215400](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/46193215400) y el de 4E.4AB [46193354393](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/46193354393) terminaron en éxito. [PR #150](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/pull/150) permanece en borrador mientras se validan el nuevo HEAD y los escenarios pendientes. El documento anterior registra la inspección inicial y su estado NO-GO, no el resultado final de este candidato.

## Evidencia de CI y límites de QA

[Workflow 46198589669](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/46198589669), SHA `40bfd3f50eb22278251c42364d455b41224d260c`: Database, Edge, Frontend y Extraction sandbox aprobados; 3.179 aserciones pgTAP en 44 archivos, concurrencia de revisión con dos sesiones PASS y asesores de seguridad locales ejecutados. La ejecución [46198542170](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/46198542170) también aprobó los cuatro jobs. El Preview de Vercel del SHA `ebc53ce0b7ad9f7d3086b83047b513292c476ea9` quedó READY; es evidencia de build, no de funcionamiento contra Cloud. El HEAD posterior debe contar con su propia ejecución.

La cobertura automatizada nueva incluye pruebas de contrato frontend y pgTAP, pero no sustituye una prueba interactiva de recarga y manejo de errores en navegador. No se declara el conjunto C01–C25 íntegramente validado: faltan QA funcional de interfaz y verificación de todos sus casos bajo un esquema aislado. Las dependencias apiladas siguen abiertas, por lo que el PR permanece en borrador sin merge. No activar el flag en Cloud.

## Preparación Cloud para QA — en curso

Autorizada expresamente por el propietario. En OneFacility (`hplchnsseylngjopgbtl`) se aplicaron los blobs exactos del SHA `eed7a873b41e40558e8fbf74d3cfa16e78c08328`, con estas versiones del historial Cloud:

| Repositorio | Cloud | Migración |
|---|---|---|
| 20261128220000 | 20261128230410 | 4E.1 extracción |
| 20261128223000 | 20261128230420 | 4E.3C DOCX/TXT |
| 20261128224000 | 20261128230429 | 4E.4AB evidencia |
| 20261128224733 | 20261128230437 | 4E.4C revisión |

Las seis tablas privadas tienen RLS y no conceden DML a `anon` o `authenticated`. Los wrappers públicos son invoker; las RPC de lectura/revisión autenticadas existen, la revisión antigua no es ejecutable por `service_role` y el actor se deriva de `auth.uid()`. El asesor Cloud mantiene 144 avisos históricos de funciones públicas definer y un aviso de contraseñas filtradas; el aviso informativo de RLS sin política subió de 10 a 16 por las seis tablas privadas sin acceso directo. No se cambiaron esos controles históricos.

Antes y después de cada migración, las huellas de oportunidades (5), adjuntos (2) y análisis (3) coincidieron. También se registraron 9 partidas de análisis, 3 revisiones, 4 auditorías Gmail, 6 intentos y 19 eventos documentales. Ante fallo de migración se detiene la secuencia y se inspeccionan el historial y los objetos efectivos antes de una reparación específica; no se ejecuta reset ni borrado sobre producción.

Variable `VITE_ROMAX_EXTRACTION_REVIEW_ENABLED=true` creada solo para Preview de `feature/romax-r3-gmail-4e4c`, sin cambiar Production. El redeploy `dpl_Qedsx7U8gZsv2wv2e55dYqEDftLj` para `eed7a873` está READY; Vercel Authentication protege la URL y aún no se ha verificado la aplicación autenticada ni el flag en el bundle. El despliegue productivo anterior es `dpl_5yPrNT5eZ6iG42XwJh2qsyfMKRDr`, SHA `9117364a087871e3d84b2b21ca070d3f8effff47`.

El fixture sintético está preparado localmente pero **todavía no existe en Cloud**. El conector disponible no expone carga de Storage y la CLI local no tiene sesión; el dashboard de Supabase pide inicio de sesión. No se insertarán metadatos de cuarentena que apunten a un objeto inexistente. La oportunidad reservada se identificará como `QA-R3-GMAIL-4E4C`; la creación y comprobación de RPC quedan pendientes de cargar el objeto sintético privado. No declarar `PREPARE_4E4C_QA=PASS` ni QA visual PASS todavía. El motor continúa desactivado y el PR no tiene merge.

## Fixture sintético y QA pendiente del propietario

Se cargó un archivo sintético de 225 bytes al bucket privado, SHA-256 `f32097f88849d9e01abc4200890e30a941effef474f26f0e119fbea7ea656230`. El dashboard creó además marcadores de carpeta bajo el prefijo QA. El fixture se insertó de forma atómica después de comprobar el objeto y sin alterar restricciones. Referencias para control y futura limpieza autorizada:

- Oportunidad `QA-R3-GMAIL-4E4C`: `06385fc1-c22a-462d-b0f2-685249e245c0`.
- Documento sintético `QA-R3-GMAIL-4E4C.txt`: `f2c5521b-601a-473a-bd6c-32e80e1fb759`; intento `7e19f2e3-2ee2-4445-9034-666bc06e5d89`.
- Ejecución completa generación 1: `e00f74a6-7624-40bc-b608-954014da677c`, cuatro candidatos pendientes. Ejecución parcial generación 2: `9046b5ba-cdbf-4c94-8fc8-7bf97862843a`, un candidato pendiente.
- Las ejecuciones son registros administrativos sintéticos: no se ejecutó el motor ni se interpretó un documento real. El documento permanece en cuarentena sin escaneo y no debe usarse para probar descarga o detección Gmail.

Con la identidad del owner activo y rol autenticado, las RPC de trabajos, candidatos, evidencia y contadores devolvieron las dos ejecuciones y 4+1 pendientes. Una transacción revertida verificó aceptación, reintento idéntico, conflicto de clave, versión obsoleta, motivo obligatorio, generación incorrecta y reconocimiento de ejecución parcial; después quedaron cero eventos persistentes. Las huellas de las cinco oportunidades, dos adjuntos, tres análisis, nueve partidas, tres revisiones, cuatro auditorías Gmail, seis intentos y 19 eventos documentales preexistentes coinciden con la línea base. El nuevo evento documental pertenece solo al fixture. No existe análisis técnico de la oportunidad QA.

Ruta prevista: iniciar sesión con el usuario autorizado de ROMAX → **Solicitudes comerciales** → buscar `QA-R3-GMAIL-4E4C` → abrir detalle → **Documentos** → **Extracción de información técnica** → consultar la ejecución completa o parcial. No usar «Detectar adjuntos» ni «Descargar» en el fixture.

| QA | Acción y resultado esperado |
|---|---|
| Q01–Q02 | Abrir la oportunidad y consultar las ejecuciones: candidatos y evidencia visibles. |
| Q03 | Aceptar luminarias: aceptada. |
| Q04–Q05 | Corregir tubería de 25 a 30 m con justificación: corregida y original conservado; sin justificación se bloquea. |
| Q06–Q07 | Rechazar pintura con motivo: rechazada; sin motivo se bloquea. |
| Q08–Q10 | Ver historial y contadores; recargar: actor, fecha, versión y decisiones persisten. |
| Q11 | Reconsiderar: nueva versión auditada. |
| Q12 | Revisar la ejecución parcial: exige reconocimiento explícito. |
| Q13 | Dejar accesorios pendientes: el contador no indica revisión completa. |
| Q14 | Revisar el mismo candidato en dos pestañas: la segunda recibe conflicto de versión. |
| Q15 | Consultar análisis técnico: la revisión no lo modifica. |

La ejecución [46200000752](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/46200000752) aprobó los cuatro jobs del SHA documental `e6e5f5fa5cfc19e8073db2c87ca78dde7fead9da`. El Preview de ese SHA está READY. La protección Vercel solicita inicio de sesión; todavía falta comprobar la aplicación autenticada y el flag incorporado en su build. QA visual sigue pendiente; no declarar PREPARE PASS hasta verificar ese control y el Preview del HEAD vigente.

## Verificación de acceso al Preview

Con el usuario autorizado de ROMAX se comprobó en el Preview del SHA `7a5877536d884efb9e74d7992565f27c0f12abc7` la ruta Oportunidades → Solicitudes registradas → `QA-R3-GMAIL-4E4C` → Documentos. La interfaz de extracción está visible: generación 1 muestra cuatro pendientes y generación 2 muestra un pendiente, aviso de cobertura parcial y evidencia literal. No se realizaron decisiones en la interfaz. El flag de rama está incorporado y funcional; el propietario debe ejecutar Q03–Q15 y confirmar los resultados. [CI 46200349971](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/46200349971) aprobó los cuatro jobs para ese SHA. El Preview está protegido por autenticación de Vercel y de OneFacility.

## QA Gmail y correctivo UX — 2026-12-01

Propietario confirma sincronización mediante alias estable de rama y seis pruebas manuales de regresión Gmail PASS; acceso a oportunidad sintética Q01 PASS. Captura confirma acceso a sección de extracción y generación parcial visible, motor operativo desactivado. Archivo sintético descargado contiene cinco conceptos previstos; decisiones de propuestas todavía no verificadas. El propietario aprobó GMAIL-UX-01/02: vista comercial por defecto, filtros Todas/Excluidos y decodificación de entidades comunes/númericas como texto React, sin HTML activo. Se conservan conversaciones vinculadas y casos de revisión; no se cambia clasificación, importación, tokens ni datos del servidor. Los contadores corresponden a páginas cargadas. Pendientes CI del nuevo HEAD, QA visual de ambos correctivos y Q02–Q15. Sin merge ni producción.


## Seguimiento UX y homologación (2026-12-03)

Los correctivos preliminares se recuperaron en `0d36fe57a09ac1aaeaba317fc9bd021e5d95374a`; [Actions 47224706435](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/47224706435) aprobó frontend, edge, database y sandbox. El Preview estable construyó ese commit. La validación visual y funcional completa aún está pendiente de sesión autenticada. El motor documental permanece desactivado.

Cloud registra las cuatro migraciones de extracción con versiones 20261128230410, 20261128230420, 20261128230429 y 20261128230437. Sus contenidos tienen el mismo MD5 que los archivos de GitHub al normalizar CRLF a LF; no se han reaplicado ni modificado registros. Las decisiones sintéticas siguen siendo una aceptada, una corregida, una rechazada y una pendiente en la generación completa; la parcial tiene una pendiente. La migración de observación opcional sigue pendiente de los controles de liberación. El PR #151 está fusionado en productization/mvp; la cadena abierta se remonta al #132.

La prueba local de alertas usaba conexiones dblink a un puerto fijo, y al redirigirlas a una base aislada se observó espera por bloqueo de transacción. Las pruebas mantienen la concurrencia real y agregan límites de espera y limpieza; requieren CI del nuevo commit. Los tres diagnósticos TypeScript en Index.tsx corresponden al mismo archivo anterior a este lote y se controlan con la comprobación de línea base existente.
