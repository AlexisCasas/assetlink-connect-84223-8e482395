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

## 5. QA de privacidad posterior al despliegue (03D.4)

`romax-gmail-ai-shadow` v6 desplegada con la máscara de 03D.3 (código desplegado = repositorio; 23/23 pruebas pasan sobre el código desplegado). Etiquetas intactas (30, misma huella), 0 predicciones, 0 uso de IA, 9 oportunidades sin cambio, `verify_jwt` activo, `ROMAX_AI_SHADOW_SEND_ENABLED` sin tocar.

Revisión en producción de los 30 correos con el contenido enmascarado:

| Medida | Antes (v5) | Después (v6) |
| --- | --- | --- |
| Correos con nombres de personas visibles | 5 de 30 (#2, #4, #13, #20, #25) | 1 de 30 (#25) |
| Correos, enlaces, teléfonos de 9 dígitos visibles | 0 | 0 |
| Referencias `SC-…` / `RMX-…` conservadas | sí | sí |
| Alertas orientativas de la pantalla | 13 | 15 |

Los correos #2, #4, #13 y #20 quedaron limpios. En el #25 queda un nombre completo en tres cabeceras `Cc`: la cabecera se partió con un salto de línea en medio del nombre y la regla de contexto solo unía palabras con espacio. También se comprobó que no quedan nombres de pila conocidos sueltos en ningún otro correo.

**Corrección 03D.4:** nueva regla en `maskContactContext` para dos o tres palabras capitalizadas separadas por salto de línea, tras `,` `;` `:` o inicio de línea y antes de `<[correo]>` o `[telefono]`. Respeta las áreas y empresas (`NOT_A_NAME`, marcas de sociedad). Pruebas sintéticas con nombres inventados.

Veredicto QA: **no concluyente hasta desplegar 03D.4 y repetir el QA**. No se confirmó ninguna revisión de privacidad.

## 6. Pendiente

1. Autorización para fusionar 03D.4 y desplegar de nuevo solo `romax-gmail-ai-shadow` (el digest cambia otra vez).
2. Repetir el QA de privacidad hasta 30/30 sin fugas.
3. Confirmar facturación activa de Gemini, alcance autorizado por ROMAX y autorización expresa para activar `ROMAX_AI_SHADOW_SEND_ENABLED` y ejecutar Gemini.
4. Fijar `ROMAX_AI_SMOKE_ENABLED=false` (la función de humo responde 503 por falta de secreto, pero el interruptor aparece activo).
