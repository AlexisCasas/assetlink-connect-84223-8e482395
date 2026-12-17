# ROMAX — PRI-01A.1: diseño y preparación de la priorización comercial

Fecha: 16/12/2026 (Lima). **Estado: propuesta pendiente de aprobación. Nada de esto está implementado.**

Base revisada: `productization/mvp` en `5bc1403338dbaed07c2df2a4068de3ede08c9b72`.
Fuentes: [PR #205](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/pull/205) (`ROMAX_PRI_00_SEG_00_AUDIT_20261216.md`, head `5f785d8`) y [PR #204](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/pull/204) (`ROMAX_CLIENT_CLARIFICATIONS_20261215.md`, head `e4f312b`). Ambos abiertos, sin fusionar. La rama productiva no cambió desde la auditoría.

Todos los ejemplos son sintéticos.

## 1. Resumen para revisar con ROMAX

- Cada solicitud tendría un **nivel** con un **motivo escrito**, no un puntaje.
- El nivel se decide sobre todo por el **plazo que una persona ya revisó**. Un dato sugerido por el correo se muestra como aviso, pero no mueve la solicitud.
- Cualquier persona autorizada puede **cambiar el nivel a mano**, con motivo. El sistema nunca lo pisa.
- Un **descuento** se muestra como aviso. No sube la prioridad por sí solo.
- La bandeja sigue ordenada por recepción; "Ordenar por prioridad" es una opción.

Las decisiones que faltan están en la sección 7.

## 2. Qué se reutiliza

| Necesidad | Ya existe | Uso propuesto |
|---|---|---|
| Plazo (fecha y hora Lima) | `romax_request_revisions` / `romax_request_current`; `deadlineStatus`, `dateInLima` | Única fuente del plazo vigente |
| Evidencia y propuesta de plazo | `deadline_observations` (`pending`/`accepted`/`rejected`), `enrichment_preview`, `parseDeadlineEvents` | Releer el hilo y confirmar, sin parser ni Gemini nuevos |
| Ampliaciones | `deadlineHistory`, observaciones `extension` | Explicar por qué cambió el plazo |
| Especialidad | Catálogo `specialties` (8 valores) en la ficha | Filtro actual; criterio solo si se aprueba |
| Cliente | Maestro `commercial_clients`, ID-01, filtro por cliente | Sin ficha paralela |
| Seguimientos y reajustes | `romax_gmail_ai_messages.intent`, `romax_gmail_ai_decisions.thread_id`, `RequestConversation` | Avisos informativos |
| Revisión humana e historial | Patrón de `romax_gmail_ai_corrections` (solo inserción, RLS, RPC con motivo) | Molde para el ajuste manual |
| Bandeja | `collectPages` → filtros → `paginate`, `ListMemory`, `OpportunitiesView` | Se añade orden y filtro antes de paginar |

## 3. Hallazgos que condicionan el diseño

1. **Casi no hay datos confirmados.** Según PR #205, muy pocas solicitudes tienen plazo y ninguna especialidad. Las creadas por IA no traen plazo ni especialidad: alguien debe revisarlos. Al inicio la mayoría quedará en "Falta plazo".
2. **No hay una acción que marque "Cotizada".** `deadlineStatus` cierra `quoted` y `discarded`, pero en el código revisado solo se escriben `new`, `in_analysis` (al guardar un análisis) y `discarded` (al corregir una confirmación de IA). Aprobar una versión de cotización no cambia el estado. Sin resolverlo, las solicitudes ya atendidas se acumularían como vencidas (decisión P6).
3. **No existe dato de urgencia, facilidad ni categoría de cliente.** Solo pueden venir de una persona o de una regla que ROMAX apruebe.
4. **`adjustment` no distingue descuento** de cambio de alcance o de plazo.
5. **La ficha no admite campos nuevos sin romper compatibilidad:** `save_review_core` exige exactamente su lista de claves. La prioridad no debe ir dentro del snapshot.
6. **No debe ser una columna de `romax_opportunities`:** la política actual permite `UPDATE` directo a cuatro roles, así que se podría sobrescribir sin historial.

## 4. Propuesta funcional

### 4.1 Niveles (orden y nombres por aprobar)

| Nivel | Condición propuesta |
|---|---|
| 1 · Atender primero | Plazo revisado que vence dentro de **N** días (incluido hoy) |
| 2 · Vencida por resolver | Plazo revisado ya pasado y la solicitud sigue abierta |
| 3 · Falta plazo | Sin plazo revisado |
| 4 · En plazo | Plazo revisado posterior a N días |
| Cerrada | `quoted` o `discarded`; fuera de la cola, al final |

**N no está aprobado.** El sistema usa hoy 3 días para "Por vencer"; es un valor heredado, no una regla comercial.

Urgencia, cliente, especialidad y facilidad, **si se aprueban**, ordenan *dentro* de un nivel. Recomendación: que ninguno cambie de nivel por sí solo; para una excepción está el ajuste manual.

### 4.2 Datos, origen y confianza

| Dato | Origen | Se considera | Si falta |
|---|---|---|---|
| Plazo | Revisión vigente de la ficha | **Confirmado** | Nivel 3, "Sin plazo revisado" |
| Plazo propuesto | Observación `pending` o ambigua | **Por revisar**: aviso, no ordena | Sin aviso |
| Urgencia expresada | Marca de una persona, con la frase y el mensaje | Confirmado | "Sin indicar" (no significa "no urgente") |
| Cliente | `commercial_client_id` | Confirmado por persona, o **automático** (ID-01, remitente verificado), rotulado distinto. `suggested_match` es inferido y no se usa | "Sin cliente" |
| Especialidad | Ficha revisada | Confirmado | "Por determinar" |
| Facilidad de atención | Marca de una persona | Confirmado | "Sin evaluar" |
| Seguimiento o reajuste | Intención del mensaje (IA ya ejecutada) | **Inferido**: aviso | Sin aviso |
| Recepción | `received_at` | Hecho | Va al final de los empates |

"Sin dato" nunca se convierte en "no" ni en cero.

### 4.3 Información contradictoria

| Caso | Tratamiento |
|---|---|
| Plazo vigente y una observación `pending` con otra fecha | Manda el vigente; aviso "Hay otro plazo por revisar" |
| Fecha ambigua o día de semana que no coincide | No se puede aceptar (ya es así); aviso "Plazo por revisar" |
| Mensaje de seguimiento o ajuste posterior a la última revisión | Aviso "Hay mensajes después de la revisión" |
| Plazo anterior a la recepción | Aviso "Verificar fecha"; se calcula como está |
| Fecha sin hora | Vence al terminar el día en Lima (comportamiento actual) |
| Ficha no disponible (error de lectura) | No se calcula prioridad; se dice. No se trata como "sin plazo" |
| Conversación no disponible | Se calcula igual; "Avisos de correo no disponibles" |

### 4.4 Orden y empates

1. Nivel efectivo (el manual, si existe).
2. Criterios secundarios aprobados (vacío hasta que se aprueben).
3. Plazo: fecha y hora ascendente; sin hora = fin del día; sin plazo al final.
4. Recepción: la más antigua primero (decisión P7).
5. `created_at` ascendente y luego `id`: orden total y estable.

### 4.5 Ajuste humano

- Elegir nivel 1–4, **motivo obligatorio** (3–500 caracteres). "Volver al cálculo" es otro registro, no un borrado.
- Se guarda quién, cuándo, el nivel calculado y sus motivos en ese momento.
- El ajuste permanece hasta que una persona lo cambie. Si después cambian los datos, se muestra "Revisar: cambiaron los datos desde el ajuste" junto al nivel calculado actual. No se reemplaza.
- El cierre (`quoted`/`discarded`) prevalece para sacar la solicitud de la cola; el ajuste queda en el historial.

### 4.6 Recálculo

El nivel calculado **no se guarda**: se obtiene de los datos al cargar, actualizar o guardar una revisión, y al cambiar el día en Lima. Por eso no hay cron, backfill ni riesgo de pisar decisiones; solo se almacena lo que decide una persona. Limitación: no habrá historial del nivel calculado, salvo el capturado en cada ajuste.

### 4.7 Cómo se ve

En cada fila de **Solicitudes → Confirmadas** (tabla y tarjeta móvil), dentro de la celda "Solicitud" para no añadir columna:

```text
[1 · Atender primero]  Vence mañana 17:00 · plazo revisado
[2 · Vencida]          Venció el 10/01 · confirmar si sigue abierta
[3 · Falta plazo]      Sin plazo revisado · hay una fecha por revisar
[1 · Ajustada a mano]  "Visita ya coordinada" · calculado: 4
```

El detalle muestra los criterios, su origen, los avisos, el control de ajuste y el historial. Se corrige de paso el texto desactualizado de `RequestDetail.tsx` que dice que plazo y especialidad están pendientes.

### 4.8 Ejemplos ilustrativos (suponiendo N = 3, solo para el ejemplo; hoy = lunes)

| Solicitud ficticia | Datos | Resultado |
|---|---|---|
| A: tablero eléctrico | Plazo revisado: martes | Nivel 1 |
| B: pintura de oficina, pide descuento | Plazo revisado: en 3 semanas | Nivel 4, aviso "posible reajuste" |
| C: fuga de agua, escribe "urgente" | Sin plazo revisado | Nivel 3, aviso; pasa a ser urgencia confirmada solo si alguien la marca |
| D: mantenimiento | Plazo revisado: viernes pasado | Nivel 2 |
| E: como A, plazo ampliado por correo | Ampliación `pending` | Sigue en nivel 1 con el plazo anterior y aviso "Hay otro plazo por revisar" |
| F: B subida a mano | Motivo registrado | Nivel 1 "Ajustada a mano"; B conserva "calculado: 4" |

## 5. Diseño técnico (para PRI-01A.2)

### 5.1 Cálculo

Módulo puro nuevo `src/components/provider/romaxPriority.ts`: recibe oportunidad, snapshot vigente, ajuste vigente, avisos y `now`; devuelve `{level, effective, reasons[], warnings[], sortKey}`. Reglas y N son constantes con `rulesVersion`; no hay editor de reglas en este incremento. Reutiliza `dateInLima` y las reglas de vencimiento de `deadlineStatus` (la función actual no cambia su contrato ni el filtro "Plazo").

`now` se fija por carga y se renueva al cambiar el día; hoy el memo de plazos puede quedar desactualizado en una pestaña abierta toda la noche.

### 5.2 Almacenamiento

Una tabla nueva, solo de inserción: `romax_priority_assessments`.

- `organization_id`, `opportunity_id`, `revision` (PK compuesta; FK al par de `romax_opportunities`).
- `override_level` (1–4 o nulo), `urgency` y `urgency_evidence` (frase e id de mensaje, o nulos), `ease` (nulo o valor aprobado).
- `reason`, `actor_id`, `created_at`, `request_id`.
- `computed_level`, `computed_reasons`, `rules_version`, `input_fingerprint`. Vienen del navegador: son contexto de auditoría, no una autoridad.

Cada fila es el estado completo de la evaluación. Vista `romax_priority_current` con `security_invoker`. Las columnas de urgencia y facilidad solo se crean si ROMAX aprueba esos criterios.

Cliente preferente, si se aprobara: tabla pequeña ligada a `commercial_clients`, diseñada después de P4.

### 5.3 Escritura y permisos

RPC `romax_priority_assess(p_org, p_opportunity, p_expected, p_request, ...)`, `SECURITY DEFINER` con `search_path=''`:

- `auth.uid()` miembro activo con rol permitido (P8) en una organización proveedora activa.
- La oportunidad pertenece a `p_org`; bloqueo de fila.
- `p_expected` = última revisión, o error `40001`; `request_id` repetido es idempotente.
- Sin `INSERT`/`UPDATE`/`DELETE` para `authenticated`; disparador de inmutabilidad como en las tablas actuales.
- Lectura con RLS para `owner`, `admin`, `manager`, `quote_manager`.

No escribe en `romax_opportunities`, en la ficha ni en tablas de Gmail.

### 5.4 Bandeja, filtros y paginación

- La bandeja ya lee **todas** las solicitudes autorizadas y filtra en el navegador. El orden va entre filtrar y `paginate`; no cambia la consulta ni el tamaño de página.
- Selector "Ordenar": `Recepción` (actual, por defecto) | `Prioridad`. Filtro "Prioridad": niveles y "Ajustadas a mano".
- Orden y filtro se guardan en `ListMemory`; cambiarlos vuelve a la página 1. "Limpiar filtros" conserva el orden.
- Los KPI, los filtros actuales, las dos pestañas principales y "Por evaluar" no cambian.
- Tras un ajuste la fila puede cambiar de página; el detalle sigue abierto por `id`.
- Avisos de correo: lectura paginada y completa (`collectPages`), sin el límite silencioso de 1000 de `loadConversations`. Hilos = `source_thread_id` + `decisions` de la oportunidad. Los hilos vinculados a mano desde alertas pueden faltar hasta SEG-01, y así se indicará.
- Si el volumen crece mucho, el orden deberá pasar al servidor; no es necesario hoy.

### 5.5 Compatibilidad y activación

- Migración aditiva, sin backfill. Solicitudes antiguas y manuales se calculan con lo que tengan.
- Bandera `VITE_ROMAX_PRIORITY_ENABLED`, apagada por defecto. Sin la tabla, no se ofrece el ajuste y la bandeja funciona como hoy.
- Sin cambios en funciones Edge, worker, cron, presupuesto, flags del piloto ni llamadas a Gemini. Alcance Gmail desde el 14/12/2026 y sincronización cada 30 minutos y manual, sin cambios.

## 6. Pruebas exigidas

| Grupo | Casos |
|---|---|
| Plazo | Sin plazo; vencido; hoy con y sin hora; límite N y N+1; cambio de día en Lima; fin de mes y año |
| Contradicciones | Observación pendiente distinta; ambigua; ampliación; plazo anterior a la recepción; mensaje posterior a la revisión |
| Orden | Empates en cada clave; mismo resultado con la entrada desordenada; nulos al final; orden antes de paginar sin duplicar ni omitir filas |
| Ajuste | Crear, cambiar, volver al cálculo; motivo vacío o largo; historial inmutable; conflicto de revisión; reintento idempotente; datos cambian y el ajuste se conserva |
| Estados | `quoted`, `discarded`, reapertura según P6 |
| Permisos | Cada rol permitido; rol no permitido; miembro inactivo; organización suspendida; cliente empresa; otra organización en lectura, RPC y avisos; `INSERT`/`UPDATE` directo rechazado |
| Compatibilidad | Sin tabla; sin ficha; bandera apagada; instalación limpia y actualización de base desechable (pgTAP) |
| Regresión | `tests/ui` actuales (dos pestañas), `tests/romax-r3-sol-*.test.ts`, QA Gmail IA, filtros y memoria de lista, build, `tsc` y ESLint |

El incremento necesita un workflow propio (`romax-pri-01a.yml`) que dispare con estos archivos: los actuales no cubren todos y `package.json` no tiene script de pruebas.

## 7. Decisiones para Alexis y ROMAX

| # | Pregunta | Opciones | Recomendación |
|---|---|---|---|
| P1 | ¿Cómo se prioriza? | a) Niveles con motivo · b) Puntaje con pesos · c) Solo orden por plazo + ajuste manual | **a.** Se explica sin inventar pesos |
| P2 | ¿Cuántos días son "atender primero" (N)? ¿Calendario o hábiles? ¿Plazo de entrega de la cotización, de respuesta, o ambos? | Lo define ROMAX | Un solo plazo (el de entrega de la cotización) y días calendario para empezar |
| P3 | ¿Dónde van las vencidas? | a) Arriba de todo · b) Después de "atender primero" · c) Al final | **b.** No tapan lo que aún se puede cumplir |
| P4 | ¿Influye el cliente? | a) No por ahora · b) Lista de preferentes · c) Categorías | **a**, hasta que ROMAX entregue la lista y su motivo |
| P5 | ¿Influyen urgencia, especialidad y facilidad? ¿Qué especialidad primero? ¿Qué es "fácil"? | No · desempatan · suben de nivel | Urgencia marcada a mano desempata; especialidad y facilidad esperan una definición |
| P6 | ¿Cuándo sale una solicitud de la cola? ¿Un reajuste la reabre? | a) Botón "Cotización enviada" · b) Al aprobar la cotización · c) Más adelante con COM-01 | **a**, registrado con persona y fecha; aprobar no es lo mismo que enviar. Un reajuste la reabre solo si alguien lo confirma |
| P7 | En empate, ¿qué va primero? | La más antigua · la más reciente | La más antigua |
| P8 | ¿Quién puede ajustar? | a) Los cuatro roles comerciales · b) Solo owner/admin/manager | **a**, con motivo e historial |
| P9 | ¿Un descuento o reajuste sube prioridad? | No, solo aviso · desempata · sube | **Solo aviso** |
| P10 | ¿"Falta plazo" va antes o después de "En plazo"? | Antes · después | **Antes**: lo desconocido podría ser urgente |

**Imprescindibles para construir PRI-01A.2:** P1, P2, P3, P6 y P10. Las demás pueden quedar con la opción conservadora ("no influye") y cambiarse después.

## 8. Plan del siguiente incremento (PRI-01A.2)

Cada paso es un PR con datos sintéticos, sin fusionar ni desplegar sin autorización.

1. **Motor puro y pruebas** (`romaxPriority.ts`) con las decisiones aprobadas.
2. **Bandeja**: nivel, motivo, orden y filtro; texto de `RequestDetail`; bandera apagada.
3. **Ajuste e historial**: migración aditiva, RPC, RLS, pgTAP y concurrencia.
4. **Salida de la cola** según P6, con su propia auditoría (no está cubierta por la tabla de 5.2).
5. **QA y preflight**: CI, Preview con datos sintéticos, revisión visual y móvil. Migración Cloud y activación solo con autorización separada.

Fuera de PRI-01A.2: asignación de responsable (R3-SOL.3), continuidad de hilos (SEG-01A), plazos desde adjuntos (PRI-01B), descuentos estructurados (ECO-02), lectura automática de plazos sin revisión, editor de reglas.

## 9. Limitaciones

- Revisión estática de código y documentos. No se consultó Cloud, no se ejecutó la aplicación ni pruebas, no se inspeccionó la función desplegada.
- Las cifras de datos disponibles provienen de PR #205 y pueden haber cambiado.
- Corrección (PRI-01A.2): la lectura de `romax_opportunities`, sus adjuntos y análisis **sí** está restringida por RLS a los cuatro roles de la pantalla (migración `20261118103000`). La versión anterior de este documento decía lo contrario por error. Los datos legibles por cualquier miembro activo son otros (clientes, contactos, histórico de cotizaciones); ver la revisión de permisos en el PR #208.
- Releer el hilo para proponer plazos está limitado al propietario y depende de su bandera; los demás roles escriben el plazo a mano.
