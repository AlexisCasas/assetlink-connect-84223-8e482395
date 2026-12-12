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

Veredicto de esa ronda: fuga en 1 correo; no se confirmó ninguna revisión.

## 6. QA final de privacidad (12/12/2026)

03D.4 fusionada (PR #180, commit `2dd7442`) y `romax-gmail-ai-shadow` v7 desplegada, con `verify_jwt` activo y la huella SHA-256 de revisión conservada. Etiquetas intactas (30, misma huella), 0 predicciones, 0 uso de IA, 9 oportunidades, una sola evaluación.

Se recargó la evaluación en producción y se leyó el contenido enmascarado de los 30 correos:

| Medida | Resultado |
| --- | --- |
| Correos con nombres de personas visibles | 0 de 30 |
| Correos, enlaces o teléfonos visibles | 0 |
| #25 (cabeceras partidas) | enmascarado |
| Alertas orientativas | 15, revisadas al leer: sin datos personales |

Residuos observados que no identifican a nadie: una inicial suelta en una firma, nombres de distritos o sedes, y ocultamiento de más en algunas sedes y asuntos. El correo #4 (rebote) incluye bloques técnicos codificados y opacos de cabeceras; no se decodificaron.

**Confirmación en la pantalla: 15 de 30.** Los 15 correos con alerta piden un cuadro `confirm()` del navegador que el panel automatizado cancela siempre. No se alteró la página para saltarlo. Las confirmaciones viven solo en la pestaña abierta.

## 7. GO / NO-GO para Gemini

- **Privacidad del contenido:** GO.
- **Ejecución hoy:** NO-GO, hasta cumplir:
  1. Confirmar la privacidad 30/30 en un navegador que muestre los cuadros de confirmación, en la misma pestaña desde la que se ejecutará la IA.
  2. Confirmar facturación activa de Gemini y alcance autorizado por ROMAX.
  3. Autorización expresa para activar `ROMAX_AI_SHADOW_SEND_ENABLED` y ejecutar.
  4. Fijar `ROMAX_AI_SMOKE_ENABLED=false`.

## 8. Exclusión de contenido técnico (03D.6, 12/12/2026)

Antes del piloto, las confirmaciones de privacidad se completaron 30/30 en el navegador del propietario, que también confirmó la facturación activa, la autorización de ROMAX y los cuatro interruptores. Quedaba una observación: un correo de rebote (#4) enviaba a la IA cabeceras antispam, firmas, datos de servidores y bloques codificados o cifrados sin valor comercial.

**Corrección:** `omitTechnical` en `mask.ts`, dentro de `maskText`. Pantalla, huella SHA-256 y envío usan la misma función, así que lo revisado es lo que se envía. Cada tramo retirado se marca con `[contenido técnico omitido]`.

| Se retira | Se conserva |
| --- | --- |
| Cabeceras de transporte y antispam con sus líneas plegadas | `From`, `To`, `Cc`, `Date`, `Subject` (enmascaradas) |
| Diagnóstico del servidor y «Generating server» | Estado del rebote (por ejemplo, buzón lleno) |
| Palabras MIME codificadas, bloques Base64 de tres o más líneas, `data:` y bloques cifrados | Referencias SC/OC/RMX/TK, importes, cantidades, especificaciones, empresas, sedes y códigos sueltos |

Pruebas sintéticas en `technical_03d6_test.ts`, incluidas: lo revisado es igual a lo enviado, una huella antigua se rechaza y con el envío apagado no hay llamada al proveedor. Las pruebas de enmascaramiento de 03D.1 y 03D.3 se añaden a la CI, que no las ejecutaba.

Ensayo de las reglas sobre el texto ya enmascarado de los 30 correos, sin salir del navegador: solo cambia el #4 (de unos 14 400 a 1 700 caracteres, sin bloques opacos). No sustituye al QA posterior al despliegue.

### Presupuesto

El modo sombra solo impone el acumulado de USD 2; los límites diario (USD 1) y mensual (USD 10) no se aplican. Con los precios documentados (USD 0.25 y 1.50 por millón) y el máximo de entrada, 30 correos con un reintento cada uno quedan por debajo de USD 0.25. La estimación depende de que los secretos de precio tengan esos valores; el consumo se vigila durante la ejecución.

**Actualización del 12/12/2026:** `03E` se omitió y no habrá más ejecuciones en modo sombra, por lo que este límite ya no se desarrolla allí. El flujo operativo aplica los límites diario y mensual en `romax_gmail_ai_reserve`.

## 9. Confirmaciones dentro de la página (03D.7, 12/12/2026)

El panel pedía las confirmaciones con `window.confirm()`. Un navegador automatizado no muestra ese cuadro y lo responde con «Cancelar», así que quedaban 15 de 30 sin poder confirmarse. Las confirmaciones viven solo en la memoria de la pantalla: se pierden al recargar o al reabrir la evaluación, y antes de enviar el servidor compara la huella SHA-256 de cada correo.

**Cambio:** un diálogo propio (`useConfirmDialog`) con la misma aceptación explícita para las seis confirmaciones de la pantalla. Cancelar, Escape o cerrar equivalen a «no»; el foco inicial está en «Cancelar». No cambian las validaciones, el enmascaramiento ni el servidor.

**Consecuencia a tener presente:** un asistente automatizado puede pulsar este diálogo. La confirmación de privacidad solo debe aceptarla quien haya leído los correos, o un asistente con instrucción expresa del responsable; en el segundo caso se deja constancia.

Prueba de comportamiento en `tests/ui/shadow-confirm.test.tsx` (datos inventados), incluida en la CI.
