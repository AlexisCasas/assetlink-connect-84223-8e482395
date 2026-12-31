# GMAIL-V2: Oportunidades simplificadas y automatización

Estado: **desarrollo terminado, sin desplegar**. Ninguna migración, función, cron ni frontend de
V2 está en producción. `auto_actions_enabled` sigue apagado.

## 1. Decisiones aprobadas

- Dos pestañas: **Solicitudes** (Confirmadas, Por evaluar) y **Bandeja Gmail**.
- "Evaluación IA" sale de la navegación. Sus datos e historial se conservan y el propietario los
  consulta en Bandeja Gmail como acceso técnico.
- Sincronización cada 30 minutos, las 24 horas, más "Sincronizar ahora".
- Creación automática de solicitudes solo con las condiciones de la sección 2. La aprobación
  funcional no la activa: activarla requiere autorización aparte y los criterios de ACT-03/04.
- Sin motor de lectura de adjuntos en el clasificador (la lectura automática se agregó después, como flujo aparte). Límites de IA: USD 1 al día y USD 10 al mes.

## 2. Política de confirmación automática (`gmail-v2-p1`)

Se crea la solicitud solo si se cumple todo. Si algo falla, el correo va a **Por evaluar**.

| Condición | Dónde se comprueba |
| --- | --- |
| Intención `quote_request` y contrato de clasificación válido | motor y política |
| Evidencia literal de pedido o invitación a cotizar | política |
| La cita está en el texto nuevo del mensaje, no en el historial citado | motor |
| Remitente autenticado (SPF, DKIM o DMARC) y no interno | motor |
| Hilo completo y enmascarado; si el enmascarado falla, no se envía nada | motor |
| Sin solicitud existente por hilo o referencia, sin posible duplicado | motor y base de datos |
| Sin ambigüedad ni fechas contradictorias; con adjunto, el **cuerpo** del mensaje debe pedir por sí mismo (el asunto solo no basta) | motor |
| Presupuesto de IA disponible | proveedor |
| `auto_actions_enabled` encendido | motor y base de datos |

No hay umbral numérico de confianza: el porcentaje del modelo no decide.

Cuando el cuerpo del mensaje pide explícitamente una cotización y el adjunto aporta sus especificaciones, One puede crear la oportunidad sin esperar un clic. La creación no aprueba ni cotiza nada. Después, el worker de adjuntos registra el archivo en cuarentena, lo escanea y, si el tipo está admitido y el escaneo es limpio, genera propuestas para revisión. Si el cuerpo no expresa una solicitud clara (por ejemplo, el pedido está solo en el asunto y el cuerpo dice «ver adjunto»), el remitente no está autenticado, el hilo está incompleto, hay fechas contradictorias o aparece una posible duplicidad, queda en **Por evaluar**.

El worker toma las solicitudes de Gmail que no estén cotizadas ni descartadas, primero las que nunca revisó, en tandas de 10 cada 5 minutos. Solo conserva adjuntos de mensajes entrantes recibidos desde que el propietario encendió la lectura automática.

Decisión confirmada el 14/12: los envíos de plataformas o listas pueden crear solicitud si cumplen
todo lo anterior; con dudas de autenticidad o intención van a una persona. La
publicidad masiva sin intención comercial se excluye y queda recuperable.

El cliente, la sede y el contacto se **sugieren** con ID-01. No se crean clientes, no se
sobrescriben vínculos confirmados y no se generan cotizaciones.

Si el correo se borró de Gmail antes de leerlo (la conversación responde «no existe» o ya no
contiene el mensaje), el motor lo intenta una vez más y luego cierra el trabajo como excluido con
motivo `message_not_found`. Queda la decisión auditada, sin asunto ni remitente, no se consulta al
modelo y nadie recibe una alerta. Excepción: si la conversación ya tiene una solicitud, la base de
datos lo convierte en alerta. Cualquier otro error de Gmail se sigue reintentando.

## 3. Corrección humana

En el detalle de una solicitud "Confirmada por IA": confirmar, corregir la clasificación o
descartar, con motivo. Queda usuario, fecha, clasificación original y estado anterior. No se
descarta una solicitud en análisis o cotizada. Los descartes como promoción, spam u otro cuentan
para la regla fija del remitente. No entrena a Gemini.

## 4. Matriz de pruebas

| Caso | Prueba |
| --- | --- |
| Q01 pedido explícito | `ai-engine.test.ts` Q01; `gmail-v2/corrections.sql` |
| Q02 ambiguo | `ai-engine.test.ts` Q02 |
| Q03 solicitud clara con adjunto | `ai-engine.test.ts` Q03 a Q03l |
| Q04 publicidad | `ai-engine.test.ts` Q04 |
| Q05 respuesta a solicitud existente | `ai-engine.test.ts` Q05, Q05b; `gmail-v2/conversations.sql` |
| Q06 ya procesado | `gmail-ia-01c/test.sql` (repetición sin duplicado) |
| Q07 automática y manual a la vez | `ai-worker.test.ts` segunda ejecución; `gmail-ia-04/test.sql` |
| Q08 error de Gemini | `ai-engine.test.ts` 22, 24, 24b |
| Q09 presupuesto agotado | `ai-provider` (no llama al proveedor); la cola no consume intento |
| Q10 error de enmascarado | `ai-engine.test.ts` Q10 |
| Q11 confirmar un ambiguo | pruebas SQL y UI de resolución de alertas (GMAIL-IA) |
| Q12 recuperar excluido | `gmail-ia-05/test.sql` |
| Q13 corregir confirmación automática | `gmail-v2/corrections.sql`; `tests/ui/ai-confirmation.test.tsx` |
| Q14 sin permisos | `handler.test.ts`; `gmail-v2/corrections.sql` |
| Q15 aislamiento entre organizaciones | `gmail-v2/corrections.sql`; `gmail-ia-05/test.sql` |
| Q16 programación de 30 minutos | `gmail-v2/schedule.sh` |
| Q17 sincronización manual | `sync-control.test.ts` |
| Q18 solicitudes anteriores intactas | `gmail-v2/corrections.sql` |
| Q19 mensaje nuevo con alerta abierta | `gmail-v2/conversations.sql` |
| Q20 Evaluación IA fuera de pestañas | `tests/ui/opportunities-v2.test.tsx` |
| Q21 flag apagado | `ai-engine.test.ts` Q21; `gmail-v2/corrections.sql` |
| Q22 lote mayor que la capacidad | `ai-worker.test.ts` Q22 |
| Correo borrado antes de leerlo | `ai-engine.test.ts` G1 a G7; `ai-worker.test.ts` |

Las pruebas SQL corren en CI sobre una base desechable. No se hicieron pruebas de escritura sobre
datos comerciales reales.

## 5. Publicación (una sola autorización, en este orden)

0. Comprobar que `productization/mvp` sigue en `3b2d0e0`, que el PR #198 no cambió de SHA y que
   `auto_actions_enabled=false`. Anotar los conteos de solicitudes, alertas y decisiones.
1. Fusionar #191 con commit de fusión.
2. Fusionar #198 con commit de fusión (nunca squash ni rebase). Lleva #193 a #197 tal como pasaron
   el CI; fusionarlos uno a uno dejaría estados intermedios que fallan contra `mvp`. Comprobar que
   el árbol de `mvp` es el del PR #198 y cerrar #193 a #197 como integrados.
3. Aplicar, una por una, `20261214180000`, `20261214181000` y `20261214182000`. **No usar
   `supabase db push`** ni repetir ACT-03b. Cloud las registra con la fecha de aplicación.
4. Redesplegar `romax-gmail-connection` y `romax-gmail-ai-worker` desde el mismo SHA, con
   `verify_jwt=false` como hoy. No se redespliegan `-qa` ni `-shadow`.
5. Desplegar `mvp` en Vercel a producción (es manual: `mvp` no despliega sola). Sin cambiar variables.
6. Ejecutar `supabase/ops/gmail-v2/schedule_30m.sql` (sin la línea `\set` si no es con `psql`).
7. Verificar: un solo job `romax-gmail-ai-sync` con `*/30 * * * *`, los mismos conteos,
   `auto_actions_enabled=false` y "Sincronizar ahora" respondiendo.

No se reprocesa correo histórico: la sincronización sigue siendo incremental desde su cursor.

## 6. Rollback sin pérdida de información

| Qué | Cómo |
| --- | --- |
| Cron | `supabase/ops/gmail-ia-04/schedule.sql` (vuelve a 5 minutos) |
| Frontend | promover el despliegue anterior en Vercel |
| `romax-gmail-connection` | redesplegar desde `fcb4c0f` (igual a la v44) |
| `romax-gmail-ai-worker` | redesplegar desde `3b2d0e0` (igual a la v5) |
| Base de datos | `supabase/ops/gmail-v2/rollback_keep_data.sql`; para volver, `reapply.sql` |

Orden: cron, frontend, funciones y base de datos. Las tablas nuevas se conservan. Los scripts
`supabase/qa/gmail-v2/rollback_*.sql` borran objetos y son **solo para la base desechable de CI**.
No se vuelven a ejecutar las migraciones.

## 7. QA manual (Alexis, tras desplegar)

1. Oportunidades muestra Solicitudes y Bandeja Gmail; no muestra Evaluación IA.
2. Las solicitudes anteriores siguen en Confirmadas con sus estados, vínculos y documentos.
3. Por evaluar muestra las alertas; en una con respuestas se ve el último mensaje.
4. Bandeja Gmail: estado por correo, hora de Lima, "Sincronizar ahora" sin duplicados.
5. Enviar un correo de prueba propio con un pedido claro: con el flag apagado debe quedar en
   Por evaluar. Confirmarlo y verlo en Confirmadas una sola vez.
6. Responder ese hilo: se vincula, no crea otra solicitud.
7. Excluidos recuperables: recuperar uno y verlo en Por evaluar.

La etiqueta "Confirmada por IA" y la corrección solo se podrán probar en producción cuando se
autorice el flag.

## 8. Riesgos residuales

- Las pruebas SQL solo se han ejecutado en CI, no contra una copia de producción.
- La capacidad por ejecución es de hasta 40 correos y 60 segundos de trabajo. Con ejecuciones
  cada 30 minutos, un atraso grande tarda varias ejecuciones; "Sincronizar ahora" lo adelanta.
- Un correo que falla cinco veces queda en "Error de procesamiento" y esta interfaz no ofrece un
  botón para reintentarlo.
- Si se conecta otro buzón con correos en cola, esos correos se cierran como `message_not_found`.
- El historial de conversación solo existe para correos procesados después de la migración.
- El clasificador de Gmail no lee archivos. Una solicitud clara puede crear la oportunidad antes de procesarlos; el worker de adjuntos realiza después la cuarentena, el escaneo y la lectura aislada. Un formato no admitido o un fallo de seguridad se queda en estado de revisión/error y no produce propuestas utilizables.
