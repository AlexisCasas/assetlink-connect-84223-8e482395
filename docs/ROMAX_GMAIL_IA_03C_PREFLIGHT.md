# GMAIL-IA-03C: preflight para instalar el modo sombra

**Fecha:** 11/12/2026 · **Estado:** ejecutado el 11/12/2026; ver [resultados](ROMAX_GMAIL_IA_03C.md).

Lo que sigue es el plan previo. Cambió un punto: por decisión del propietario, el paso 4 **no se ejecutó**
y `ROMAX_AI_SHADOW_ENABLED` sigue apagado. Se activa en 03D.

## 1. Alcance

Instalar la evaluación en modo sombra y comprobar que la pantalla abre. **03C no lee correos ni
llama a Gemini**: eso es 03D.

## 2. Comprobaciones en Cloud (solo lectura, 11/12/2026)

| Comprobación | Resultado |
| --- | --- |
| Objetos `romax_ai_shadow_*` previos | Ninguno |
| Dependencias (`organizations`, `organization_members`, rol, `has_organization_role`, `romax_guard_gmail_import_audit`) | Presentes |
| Motor automático `romax_gmail_ai_*` | No instalado, y 03C no lo necesita |
| Buzón conectado | 1 |
| Su organización tiene `owner` o `admin` activo | Sí |
| Función `romax-gmail-ai-shadow` | No desplegada |
| `VITE_ROMAX_AI_EVALUATION_ENABLED` en Vercel | No existe (pestaña oculta) |
| Secretos de Gemini y Gmail | No legibles desde fuera; verificados en 02B. Revisar que sigan en el panel |

## 3. Cambios que hará 03C

| # | Acción | Detalle | Cómo se verifica |
| --- | --- | --- | --- |
| 1 | Preflight | `supabase/qa/gmail-ia-03c/preflight.sql` | `PREFLIGHT=PASS` |
| 2 | Migración | Solo `20261211170904_romax_ai_shadow_evaluation.sql`: 7 tablas nuevas, ninguna existente se modifica | `postcheck.sql` |
| 3 | Función | Desplegar solo `romax-gmail-ai-shadow`, **con** verificación JWT | Con el interruptor apagado responde `disabled` |
| 4 | Secreto Supabase | `ROMAX_AI_SHADOW_ENABLED=true` (lo escribe el responsable) | Sin sesión responde 401 |
| 5 | Variable Vercel | `VITE_ROMAX_AI_EVALUATION_ENABLED=true`, solo producción | — |
| 6 | Publicación | Despliegue **manual** de `productization/mvp` (el automático está desactivado en `vercel.json`) | La pestaña «Evaluación IA» aparece para `owner`/`admin` y muestra la lista vacía y gasto USD 0 |

`ROMAX_AI_ENABLED` se mantiene en `false`. No se crea cron.

**No pulsar «Nueva evaluación» en 03C.** A partir de ahí la pantalla lee correos y, al ejecutar la
IA, envía texto enmascarado a Gemini. El interruptor `ROMAX_AI_ENABLED=false` no lo impide: el modo
sombra tiene el suyo.

## 4. Ensayo en CI

El trabajo `shadow-only-install` reproduce el estado de Cloud (sin el motor automático): preflight,
instalación solo de la migración sombra, postcheck, rollback, reinstalación y pruebas de permisos.

## 5. Versión de la migración

El archivo se numeró `20261212000000`. Cloud lo registró como `20261211170904`; el archivo del
repositorio y la variable `SHADOW_MIGRATION` del flujo de CI se renombraron a esa versión.

## 6. Reversión

1. `ROMAX_AI_SHADOW_ENABLED=false` (efecto inmediato).
2. Quitar `VITE_ROMAX_AI_EVALUATION_ENABLED` y volver a publicar.
3. Si hace falta, `supabase/qa/gmail-ia-03a/rollback.sql` (se niega si ya hay etiquetas humanas).

## 7. Antes de 03D (no bloquea 03C)

- Decidir si los nombres de personas y empresas pueden enviarse a Gemini (el enmascarado no los oculta).
- Elegir el rango de fechas del piloto de 30 correos y quién etiqueta.
