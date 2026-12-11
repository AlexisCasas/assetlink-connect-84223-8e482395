# GMAIL-IA-03C: modo sombra instalado, con la IA apagada

**Fecha:** 11/12/2026 · **Resultado:** `GMAIL_IA_03C=PASS`

La evaluación en modo sombra quedó instalada en producción y **apagada en el servidor**. No se leyeron
correos, no se llamó a Gemini y no se creó ningún cron.

## 1. Qué se hizo

| Acción | Resultado |
| --- | --- |
| Preflight en Supabase Cloud | Proyecto correcto y activo, dependencias presentes, sin objetos previos |
| Revisión de seguridad de la migración | `MIGRATION_SAFETY=PASS`, confirmada por el propietario antes de aplicar |
| Migración | Solo la del modo sombra, registrada como `20261211170904_romax_ai_shadow_evaluation`. El SQL guardado en Cloud coincide byte a byte con el archivo revisado |
| Edge Function `romax-gmail-ai-shadow` | Versión 1, con verificación JWT |
| Vercel | `VITE_ROMAX_AI_EVALUATION_ENABLED=true`, solo producción |
| Frontend | Despliegue manual del commit `20f8bfd` |

## 2. Base de datos

| Comprobación | Resultado |
| --- | --- |
| Tablas nuevas | 7, todas con RLS |
| Privilegios de `anon` sobre ellas | Ninguno |
| Escritura de `authenticated` | Ninguna |
| Estrato de muestreo, huella y consumo | No visibles para `authenticated` |
| Políticas | 6, solo `SELECT`, filtradas por organización y rol |
| Tabla de consumo | RLS sin políticas: solo servidor (el asesor de Supabase lo informa como aviso informativo) |
| Funciones nuevas | 12; ninguna `SECURITY DEFINER`, todas con `search_path` fijo, ninguna ejecutable por `anon` ni `authenticated` |
| Filas en las tablas nuevas | 0 |

El aislamiento entre organizaciones se comprobó por catálogo en Cloud y con datos sintéticos en CI
(`supabase/qa/gmail-ia-03a/test.sql`). No se hicieron escrituras de prueba en Cloud.

### Integridad de los datos existentes

| Objeto | Antes | Después |
| --- | --- | --- |
| Oportunidades | 9 | 9, huella idéntica |
| Cotizaciones históricas | 25 | 25, huella idéntica |
| Tareas cron | 2 | 2, huella idéntica |
| Funciones SQL previas | 312 | Huella idéntica |
| Tablas previas | 104 | 104 |

Oportunidades e histórico se volvieron a comparar después de publicar el frontend: sin cambios.

## 3. Función

| Petición | Respuesta |
| --- | --- |
| Sin sesión | 401 |
| Con la clave pública | 403 `disabled` |
| `GET` | 405 |

El código desplegado se comparó archivo por archivo (15). La única diferencia: en `preview.ts`, dos
secuencias `̀`/`ͯ` de una expresión regular quedaron escritas como los caracteres que
representan. El comportamiento es el mismo. Las demás funciones no cambiaron de versión.

## 4. Interruptores

| Variable | Estado | Cómo se sabe |
| --- | --- | --- |
| `ROMAX_AI_SHADOW_ENABLED` | Apagado | La función responde `disabled` |
| `ROMAX_AI_SMOKE_ENABLED` | Apagado | La función de prueba responde `disabled` |
| `ROMAX_AI_ENABLED` | `false` | Verificado en 02B; no se modificó ningún secreto desde entonces |

## 5. Verificación visual en producción (sesión de propietario)

| Pantalla | Resultado |
| --- | --- |
| Oportunidades | Aparece la pestaña «Evaluación IA»; las 9 solicitudes se listan |
| Pestaña «Evaluación IA» | «La evaluación está desactivada en el servidor.» (esperado) |
| Ficha de solicitud y expediente | Abren |
| Histórico | 25 cotizaciones |
| Catálogo | 772 recursos |
| Consola | Solo el 403 esperado de la función apagada |
| Backend del paquete publicado | El proyecto de producción correcto |

## 6. Pruebas con datos sintéticos

Se ejecutan en GitHub Actions, con base desechable e IA simulada: permisos, etiquetado a ciegas,
presupuesto, retención, recorrido completo sin cambios en datos comerciales, e instalación de la
migración sombra sola (`shadow-only-install`). El resultado es el de los checks del PR que contiene
este documento. Ninguna llama a Gemini.

## 7. Incidencia registrada

Correlativo `RMX-2026-0212` repetido en el histórico: issue #175. El número está escrito en dos
documentos originales distintos. No se modificó ningún registro.

## 8. Reversión

1. Quitar `VITE_ROMAX_AI_EVALUATION_ENABLED` en Vercel y volver a publicar, o restaurar el
   despliegue anterior desde el panel de Vercel.
2. La función ya está apagada; puede eliminarse desde Supabase.
3. Si hace falta, `supabase/qa/gmail-ia-03a/rollback.sql` (se niega si ya hay etiquetas humanas).

## 9. Siguiente paso

Piloto `GMAIL-IA-03D`: [propuesta](ROMAX_GMAIL_IA_03D_PILOTO.md), pendiente de aprobación.
