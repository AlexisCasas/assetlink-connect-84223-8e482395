# ROMAX GMAIL-IA-01E — QA integral

Depende de IA-01D (PR #165). La migración existe en el repositorio y **no está aplicada en Cloud**.

## Migración

`supabase/migrations/20261211190000_romax_gmail_ia_foundation.sql`, generada desde el SQL probado de IA-01B/C/D. CI falla si difiere. Se nombró a mano siguiendo la convención del repositorio (en el servidor no hay Supabase CLI).

Es posterior a `20261205231437` (PR #160, ya aplicada en Cloud) y no toca sus objetos.

## Qué valida CI

- Instalación limpia con todo el esquema y pgTAP completo.
- Actualización desde la base anterior **con el esquema del PR #160**, con datos previos que deben quedar idénticos.
- Automatización apagada tras actualizar.
- Rollback sin datos, regresión y reinstalación; el rollback se niega a borrar decisiones registradas.
- Concurrencia con conexiones independientes.

Las regresiones de frontend, Edge y extracción se lanzan con `workflow_dispatch` sobre la rama.

## Hallazgo en PR #160

Su migración aborta si no existen exactamente las 25 filas reales de ROMAX. En una base limpia no puede aplicarse, por lo que sus checks de base de datos fallan y fusionarlo así rompería las pruebas de todo el repositorio. En CI se omite únicamente ese bloque de datos. Conviene corregirlo en el PR #160 (que el bloque no haga nada cuando no hay filas). No se modificó ese PR.

## Aplicación en Cloud (requiere autorización)

No usar `supabase db push`: el historial tiene versiones distintas entre GitHub y Cloud. Aplicar solo este archivo, de forma controlada, después de un respaldo, y registrar su versión.

## Cursor durable y sincronización incremental (diseño para IA-07)

1. Tabla por organización con el último `historyId` de Gmail procesado.
2. Cada ciclo lee `users.history.list` desde el cursor y encola cada mensaje nuevo; la cola deduplica.
3. El cursor avanza solo después de encolar toda la página. Una caída repite lectura, nunca la pierde.
4. Si Gmail responde que el `historyId` expiró, se relee una ventana de días acotada y se encola de nuevo.
5. El cursor inicial es el momento de activación: no se importa histórico.

No está implementado.

## Pendientes antes de activar

- Benchmark privado y etiquetado humano (IA-00).
- Proveedor de IA (IA-02) y comparación en modo shadow (IA-03).
- Adaptador real entre motor, Gmail y base; endpoint del worker.
- Resolución de alertas e interfaz (IA-05).
- Retención de extractos.

## Rollback

Preferente: no crear o desactivar la fila de `romax_gmail_ai_settings` y no ejecutar el worker. Sin datos: `supabase/qa/gmail-ia-01e/rollback.sql`.
