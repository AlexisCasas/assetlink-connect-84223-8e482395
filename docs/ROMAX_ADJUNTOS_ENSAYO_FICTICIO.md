# ROMAX · Adjuntos: preparación del primer ensayo con archivo ficticio (2026-12-22)

Solo repositorio. No se aplicó nada en Cloud, no se contrató nada, no se procesó ningún adjunto real, no se tocó Gmail, cron, piloto, datos ni tarifas. Esta rama agrupa lo de adjuntos del PR #229 (sin su trabajo de Excel, que es otro tema y choca con `mvp`) más lo del PR #237.

## 1. Reversiones: dónde están y si se probaron
La nota anterior que decía «habría que escribirlas» era errónea: ya existían, pero solo en el PR #229 (abierto), no en `mvp`.

| Reversión | Archivo | Probada |
|---|---|---|
| Las 6 migraciones de lectura (230000 → 180000, en orden inverso) | `supabase/rollback/20261218230000_…` hasta `20261218180000_…` | Sí, en CI sobre base local desechable: revierte, comprueba que no queda objeto, rol ni política, que las reglas de escaneo siguen vigentes mientras estén, que se **niegan** si hay constancias o revocaciones (salvo aceptación explícita) y que vuelven a aplicarse (`scripts/qa/romax_attachment_rollback.sh`, `romax-attachment-rollback.yml`) |
| Compuerta de un documento (`20261221170000`) | `supabase/rollback/20261221170000_romax_document_authorization.sql` | Sí, igual; se niega a borrar el historial de autorizaciones |
| Origen documental (`20261224120000`, PR #237) | `supabase/rollback/20261224120000_romax_document_origin.sql` | Sí, en CI (`romax-document-origin.yml`): revierte, comprueba y vuelve a aplicar |
| Explicación y límites | `docs/ROMAX_ADJUNTOS_REVERSION.md` | — |

Límite común: **ninguna se probó en Cloud ni en un proyecto de Supabase real**. El rol `postgres` de Cloud no es idéntico al local.

## 2. Integración posible sin contratar (y qué se añadió)
| Pieza | Estado |
|---|---|
| Pantalla → solicitud → revisión → borrador → origen → referencia histórica | existe; lógica de pantalla probada con datos ficticios y CI hasta el guardado |
| Escáner, lectura, lanzador, despachador con reintentos limitados y alertas JSON | existe (#229); 25 pruebas |
| Compuerta de un documento y modo `controlled` de los servicios | existe (#229); pgTAP de 25 comprobaciones y prueba de extremo a extremo con ClamAV real |
| **Plantillas del servidor** (`workers/romax-extraction/deploy/`): 3 archivos de entorno de ejemplo, 3 unidades systemd, `host_setup.sh` | **nuevo**; sin secretos; `test_deploy_templates.py` comprueba que cada variable existe en el servicio, que las plantillas cargan en modo de pruebas, que rechazan producción, claves de administrador y variables controladas, y que cada unidad usa su usuario y sus grupos |
| **Revisión de salud** `scripts/qa/romax_attachment_health.sql` | **nuevo**; solo lectura; 8 comprobaciones (cola atrasada, lecturas colgadas, fallos, infectados, firmas viejas, autorización vencida sin revocar, autorización abierta, interruptores abiertos); corre en CI y debe estar en silencio en una base vacía |
| Alertas | los servicios emiten una línea JSON por evento (`job_blocked`, `job_parked`, `job_out_of_scope`, `queue_unavailable`) al registro del servicio (journald). **No hay canal que avise a una persona**: decidir cuál (correo, mensajería) es una decisión pendiente |
| Prueba desde la pantalla hasta el análisis | CI: base, Auth, Storage, ClamAV y contenedores reales, hasta guardar el análisis con origen. **El navegador real contra un proyecto real no se ha probado** |

## 3. Dos modos de prueba: qué hace cada uno
| | Proyecto Supabase separado (modo `test`) | Producción controlada (modo `controlled`, #229) |
|---|---|---|
| Dónde corre | otro proyecto, sin datos de clientes | el proyecto de producción |
| Barrera | los servicios **se niegan** a arrancar si la configuración apunta a producción; la base debe llevar la marca de pruebas | producción solo con 5 datos a la vez: proyecto, organización, adjunto, ventana ≤ 72 h y **una** huella; la compuerta de la base exige una autorización de ese documento |
| Aislamiento de datos | total: lo ficticio nunca toca datos reales | compartido: roles, migraciones y objetos nuevos viven junto a los reales; lo ficticio va en una organización de prueba |
| Reversión | borrar el proyecto | scripts de la sección 1 (no probados en Cloud) más `stop_reading` |
| Probado de verdad | modo `test` contra Supabase local en CI | pruebas de unidad y pgTAP; **el modo `controlled` contra producción no se ha probado de extremo a extremo** (por diseño no se puede en CI) |
| Costo | un proyecto adicional (ver sección 4) | ninguno adicional, pero el riesgo recae en producción |
| Qué falta verificar | que las migraciones se aplican sin cambios con el rol real de Supabase; Preview apuntando al proyecto de pruebas; servidor real | todo lo anterior, más: copia de seguridad verificada, revisión independiente de seguridad y que la barrera no se salte (paquete de revisión en `ROMAX_PRUEBA_PRODUCCION_CONTROLADA.md`) |

Conclusión técnica: el ensayo en proyecto separado ensaya las migraciones, los roles, los servicios y la pantalla **sin tocar la barrera de producción**. El modo controlado debería usarse solo después, para el documento real. No se levantó ni se cambió ninguna barrera.

## 4. Decisiones que necesito de ti (lista corta)
1. **¿Ensayo en proyecto separado antes de producción?** Recomendado. Costo oficial (documentación de cómputo de Supabase): un proyecto adicional en Micro ≈ USD 0,01344 por hora (≈ USD 10 al mes); los USD 10 de crédito de los planes de pago ya cubren el primer proyecto, así que el segundo se cobra. Se puede borrar al terminar.
2. **¿Dónde corre el servidor?** Con cifra oficial verificada hoy:
   - Vercel Sandbox: CPU activa USD 0,128/h, memoria USD 0,0212/GB-h, creaciones USD 0,60 por millón. Falta comprobar que los contenedores lectores funcionen dentro.
   - Hetzner: hay centro en Hillsboro (Oregón); IPv4 €0,50/mes sin IVA; **el precio de los servidores no se pudo confirmar** (la página lo muestra vacío y «no disponible» sin sesión). No usar una cifra hasta verlo en la consola.
3. **Quién opera**: nombre de la persona que recibe las alertas, aplica parches y rota credenciales.
4. **Canal de alertas**: correo o mensajería (hoy solo el registro).
5. **Retención**: cuánto tiempo se guarda la copia del documento y quién la borra.
6. **Descarga sin escanear**: hoy hay 3 adjuntos liberados sin antivirus; ¿se apaga?
7. **Contenido hacia proveedores de IA**: hoy, no.
8. **Revisor de seguridad** distinto de quien lo construyó.

## 5. Paso inmediato para el primer ensayo
Con tu decisión de los puntos 1–3: crear el proyecto de pruebas (tú o la persona responsable, con sus credenciales), aplicar allí las 6 migraciones, la compuerta (`20261221170000`) y `20261224120000` en ese orden, instalar el servidor con `deploy/` y recorrer en pantalla un archivo ficticio de cada formato más los casos negativos (EICAR, firmas vencidas, otro documento, otra organización, imagen sin OCR, `stop_reading`).
