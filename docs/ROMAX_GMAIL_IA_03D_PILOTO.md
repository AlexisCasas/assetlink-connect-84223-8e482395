# GMAIL-IA-03D: piloto de 30 correos reales

**Fecha:** 11/12/2026 · **Estado:** muestra y etiquetas hechas (30/30); Gemini **no** ejecutado.
Este documento es la propuesta inicial; la guía vigente de privacidad está en 03D.1, 03D.2 y [03D.3](ROMAX_GMAIL_IA_03D3.md).

## 1. Decisiones del propietario (11/12/2026)

| Tema | Decisión |
| --- | --- |
| Muestra | 30 correos reales |
| Rango | 01/09/2026 al 30/11/2026 |
| Modelo | Gemini 3.1 Flash-Lite (`gemini-3.1-flash-lite`) |
| Presupuesto | Máximo USD 2 (lo impone la base de datos) |
| Nombres de empresas e importes | Se mantienen |
| Nombres de personas y direcciones exactas | Se ocultan |
| Adjuntos | No se envían |
| Etiquetado | Una persona, en One Facility |
| Comparación | Persona, Gemini y clasificador por reglas |
| Interruptores | `ROMAX_AI_ENABLED=false`, sin cron |
| Datos comerciales | No se crean ni modifican oportunidades |

## 2. Qué se envía a Google

Solo asunto y texto de la conversación. No se envían remitente, destinatarios ni adjuntos.

| Se oculta | Se mantiene |
| --- | --- |
| Nombres de personas | Nombres de empresas y sedes |
| Direcciones con número, kilómetro o manzana y lote | Distritos, ciudades y calles sin número |
| Correos, teléfonos, DNI, RUC, cuentas, enlaces | Importes, fechas, metrados, referencias SC y RMX |

**Límite conocido:** la ocultación usa reglas, no comprende el texto. Puede escaparse un nombre poco
común escrito solo, un apodo o una dirección descrita sin número; también puede ocultar de más (por
ejemplo, una orden de compra de 8 dígitos se trata como DNI). Quien etiqueta ve exactamente el texto
oculto y puede avisar si algo se escapó. Probado solo con datos sintéticos.

## 3. Privacidad y facturación (condiciones de Google, vigentes desde el 23/03/2026)

Consultado el 11/12/2026 en los [términos](https://aistudio.google.com/docs/terms) y la
[política de uso](https://aistudio.google.com/docs/usage-policies) de la API de Gemini.

| Con facturación activa (de pago) | Sin facturación (gratuito) |
| --- | --- |
| Google no usa el contenido para mejorar sus productos | Sí lo usa y personas pueden revisarlo |
| Aplica un acuerdo de tratamiento de datos | Google pide no enviar datos personales ni confidenciales |
| Guarda entradas y respuestas 55 días para detectar abusos | — |

El piloto **solo puede ejecutarse con facturación activa**. No hay retención cero con esta API.

## 4. Confirmaciones previas

| # | Confirmación | Quién | Estado |
| --- | --- | --- | --- |
| 1 | El proyecto de la clave figura como de pago en [AI Studio → API keys](https://aistudio.google.com/api-keys), columna «Plan» | Propietario | Pendiente |
| 2 | ROMAX autoriza enviar a Google los correos del 01/09 al 30/11/2026 en las condiciones de las secciones 2 y 3 | Propietario, en nombre de ROMAX (indicar quién autoriza y la fecha) | Pendiente |
| 3 | Publicar la ocultación mejorada (función y pantalla) | Propietario autoriza | Pendiente |

## 5. Guía paso a paso (cuando las tres estén confirmadas)

1. **Supabase** → Edge Functions → Secrets: `ROMAX_AI_SHADOW_ENABLED` = `true`. No tocar los demás.
2. **One Facility** → Oportunidades → pestaña «Evaluación IA» → «Actualizar». Debe mostrar gasto USD 0.00 de USD 2.00.
3. Tipo «Piloto (30 correos)», desde `01/09/2026`, hasta `30/11/2026` → «Nueva evaluación».
4. «Preparar muestra». Lee Gmail; todavía no envía nada a Google.
5. «Etiquetar siguiente» y abrir los primeros correos. **Control:** si se ve el nombre de una persona o una dirección exacta que no debería salir, detenerse y avisar.
6. «Ejecutar IA sin ver resultados». **Aquí se envían los correos a Gemini.** Las respuestas quedan ocultas.
7. Terminar de etiquetar los 30. Para cada uno: qué es el correo y si debe crear una oportunidad.
8. «Ver resultados».
9. Revisar cada desacuerdo: «Corregir etiqueta», escribir en el comentario por qué falló la IA (si la etiqueta era correcta, no cambiarla) y «Guardar». Usar «Guardar como ejemplo» en los casos que sirvan de referencia.
10. «Cerrar evaluación».
11. **Supabase:** `ROMAX_AI_SHADOW_ENABLED` = `false`.

Para detener en cualquier momento: paso 11. Las etiquetas se conservan.

## 6. Criterios para pasar a la evaluación de 300 (`03E`)

El piloto no da veredicto: sirve para ajustar las instrucciones.

- Muestra completa, etiquetada y clasificada.
- Ninguna respuesta inválida.
- Ninguna solicitud real marcada para descartar.
- Cada desacuerdo revisado y comentado.
- Ningún dato personal visible que obligue a mejorar antes la ocultación.
- Datos comerciales sin cambios.

## 7. Resultados

Antes de ejecutar: ver [03D.3, sección 8](ROMAX_GMAIL_IA_03D3.md) (contenido técnico y presupuesto).

Pendiente de ejecución. Se completará con cifras agregadas, sin contenido de correos.

| Medida | Gemini | Reglas |
| --- | --- | --- |
| Solicitudes detectadas (recall) | — | — |
| Precisión | — | — |
| Falsos positivos / negativos | — | — |

Correos en la muestra: — · Costo: — · Respuestas inválidas: —

### Desacuerdos y mejoras de las instrucciones

| Patrón observado | Casos | Cambio propuesto |
| --- | --- | --- |
| — | — | — |

## Confirmación de privacidad del piloto (12/12/2026)

- **Quién:** Claude (asistente), por autorización expresa del responsable dada en el chat. No fue una revisión humana adicional.
- **Base:** lectura por Claude del cuerpo y asunto enmascarados de los 30 correos. No encontró nombres completos, teléfonos, correos electrónicos ni documentos de identidad sin ocultar. Quedaban nombres de empresas, sedes, códigos de solicitud, parte de una dirección y una inicial suelta.
- **Cómo:** 15 correos con la confirmación masiva y 15 con alertas uno por uno, con el diálogo de la pantalla. Contador final 30/30; ninguno marcado como «Requiere corrección».
- **Sin cambios:** 30 etiquetas, 9 oportunidades y 1 evaluación; 0 predicciones y 0 consumo.
- **Alcance:** la confirmación vive en la pestaña abierta; si se recarga, hay que repetirla.
