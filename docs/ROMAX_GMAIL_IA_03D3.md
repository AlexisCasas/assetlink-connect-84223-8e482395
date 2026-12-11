# GMAIL-IA-03D.3: correctivo de privacidad tras el QA de 03D.2

**Fecha:** 11/12/2026 · **Estado:** correctivo preparado, **sin fusionar ni desplegar**.
`GMAIL_IA_03D2_PRIVACY_QA=BLOCKED` hasta desplegarlo y repetir la revisión. El piloto sigue en **NO-GO**.

## 1. QA ejecutado (producción, solo lectura)

Se cargó el contenido enmascarado de los 30 correos de la evaluación existente, sin crear nada ni confirmar revisiones.

| Comprobación | Resultado |
| --- | --- |
| Etiquetas | 30, huella idéntica a la de 03D.1; 0 predicciones; consumo USD 0 |
| Alertas automáticas | 13 de 30 |
| Correos, teléfonos y enlaces visibles | 0 |
| Referencias SC, TK y OC | Conservadas |
| Nombres de personas visibles | **Sí, en 5 de 30 correos** (números de la bandeja: 2, 4, 13, 20 y 25) |

La revisión es local al navegador y se reinicia al recargar, así que no se confirmó ninguna.

## 2. Causas (reproducidas con textos sintéticos)

| # | Patrón | Ejemplo sintético |
| --- | --- | --- |
| 1 | Nombre entre guiones antes de una referencia, si no está en la lista de nombres conocidos | `Cambio de techo - Zulema Quispe - SC-…` |
| 2 | Nombre seguido de coma y teléfono | `Contacto: Tamsin Peralta, 987654321` |
| 3 | Listas de asistentes en mayúsculas, con o sin DNI | `ELBIA CARRILLO, ONOFRE LUCANO` |
| 4 | Nombre en copia (`Cc:`) con espacios no estándar | `Ilsa<NBSP>Torrealba <correo>` |

## 3. Cambio

Solo `supabase/functions/romax-gmail-ai-shadow/mask.ts`, más pruebas sintéticas en `mask_03d3_test.ts`.

- Los espacios no estándar se tratan como espacios.
- Se ocultan nombres de 2 a 3 palabras junto a teléfono, DNI o correo, tras `Asistentes:`, `Participantes:`, `Nombre:`, `Contacto:` y similares, y entre guiones antes de una referencia.
- Se amplía la lista de nombres comunes.
- Nombres de empresas, sedes, importes, fechas y referencias se conservan (probado).

Sin migraciones, sin cambios en el frontend ni en secretos.

## 4. Límites

El ocultamiento sigue siendo heurístico:

- Un nombre desconocido escrito solo, en texto libre y sin ninguno de los patrones anteriores, puede pasar.
- Una sede o empresa de dos palabras entre guiones antes de una referencia, que no sea una palabra común de sede, puede ocultarse de más.

Por eso la revisión humana 30/30 sigue siendo obligatoria.

## 5. Pendiente

1. Autorización para fusionar y desplegar `romax-gmail-ai-shadow` (el digest cambia, así que las revisiones locales deben rehacerse).
2. Repetir el QA de privacidad hasta 30/30.
3. Autorización expresa para activar `ROMAX_AI_SHADOW_SEND_ENABLED` y ejecutar Gemini.
