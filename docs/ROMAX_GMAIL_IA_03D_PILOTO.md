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

## 6. Criterios de cierre del piloto

> Decisión del 12/12/2026: la evaluación de 300 correos (`03E`) se omite. Ver el plan maestro.

El piloto no da veredicto: sirve para ajustar las instrucciones.

- Muestra completa, etiquetada y clasificada.
- Ninguna respuesta inválida.
- Ninguna solicitud real marcada para descartar.
- Cada desacuerdo revisado y comentado.
- Ningún dato personal visible que obligue a mejorar antes la ocultación.
- Datos comerciales sin cambios.

## 7. Resultados (piloto ejecutado el 12/12/2026)

Una sola ejecución sobre la evaluación existente, con `gemini-3.1-flash-lite` e instrucciones `gmail-ia-03a-1`. Cifras agregadas; sin contenido de correos.

**Veredicto `GMAIL_IA_03D5=PASS`:** el piloto se completó y cumple los criterios. **No certifica** a Gemini: es una muestra pequeña. El responsable decidió no hacer otra evaluación (ver 7.7).

### 7.1 Detección de solicitudes de cotización nuevas

29 correos evaluables (1 marcado «No se puede evaluar» queda fuera); 9 solicitudes reales.

| Medida | Gemini | Reglas actuales |
| --- | --- | --- |
| Recall | 100 % (9/9) | 77,8 % (7/9) |
| Precisión | 90,0 % (9/10) | 77,8 % (7/9) |
| F1 | 94,7 % | 77,8 % |
| Exactitud (solicitud o no) | 96,6 % (28/29) | 86,2 % (25/29) |
| Falsos positivos | 1 | 2 |
| Falsos negativos | 0 | 2 |

Intervalo de confianza del 95 % (Wilson) para Gemini: recall 70–100 %, precisión 60–98 %. La muestra es demasiado pequeña para concluir.

**Sensibilidad:** el correo «No se puede evaluar» fue clasificado como solicitud por Gemini y por las reglas. Si se contara como falso positivo, la precisión sería 81,8 % (9/11), **por debajo del 85 %**; si fuera una solicitud real, 90,9 %. Conviene que una persona revise ese criterio, sin cambiar la etiqueta original.

### 7.2 Matriz de confusión de Gemini (filas: persona; columnas: IA)

| Persona \ IA | Solicitud | Seguimiento | Cotización enviada | Operativo | Adjudicación | Publicidad | Otro | Total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Solicitud | 9 | 0 | 0 | 0 | 0 | 0 | 0 | 9 |
| Seguimiento | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 3 |
| Operativo | 0 | 0 | 0 | 6 | 0 | 0 | 0 | 6 |
| Adjudicación | 0 | 0 | 0 | 0 | 4 | 0 | 0 | 4 |
| Publicidad | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 3 |
| Otro | 0 | 0 | 1 | 0 | 0 | 1 | 2 | 4 |

Intención exacta: 25/29 (86,2 %). Las reglas usan otras categorías (sin adjudicación ni publicidad), así que su intención exacta, 11/29, no es comparable.

### 7.3 Criterios de aceptación

| Criterio | Exigido | Resultado | Cumple |
| --- | --- | --- | --- |
| Recall | ≥ 95 % | 100 % | Sí |
| Precisión | ≥ 85 % | 90,0 % | Sí |
| Solicitudes reales descartadas | 0 | 0 | Sí |
| Respuestas válidas | ≥ 98 % | 100 % (30/30) | Sí |
| Gasto | ≤ USD 2 | USD 0,012 | Sí |

La pantalla muestra «Todavía no es concluyente», como corresponde a un piloto.

### 7.4 Lo que haría el motor de decisión (simulado, sin efectos)

Crearía 8 oportunidades: 7 correctas y 1 incorrecta (un recordatorio). Las otras 2 solicitudes reales quedarían como alerta para una persona (`commercial_evidence_not_clear`): Gemini las acertó, pero la regla de evidencia del servidor no reconoce sus frases. Ninguna se descarta. De punta a punta: precisión 87,5 % (7/8) y creación automática del 77,8 % (7/9). La simulación no busca oportunidades previas; en producción un recordatorio podría vincularse en lugar de duplicar.

### 7.5 Consumo y tiempos (30 llamadas)

- Tokens: 28.374 de entrada y 3.284 de salida (máximo 153 por respuesta). Costo registrado: USD 0,012, unos USD 0,0004 por correo, según los precios configurados.
- La pantalla informa 27.186 y 3.176 porque excluye el correo no evaluable.
- Latencia: media 1,7 s, mediana 1,7 s, percentil 95 2,2 s, máxima 2,8 s. Ejecución completa: algo más de 2 minutos.
- Sin errores ni reintentos visibles en el registro (30 predicciones, 30 reservas liquidadas).

### 7.6 Desacuerdos y mejoras propuestas (sin implementar)

| Caso | Persona / IA | Causa probable | Cambio propuesto |
| --- | --- | --- | --- |
| Recordatorio urgente de una propuesta ya pedida | Seguimiento / Solicitud | La instrucción no distingue un pedido nuevo de la insistencia | «quote_request solo si se pide algo no pedido antes en la conversación; urgencia o nuevo plazo de un pedido anterior es follow_up» |
| Aviso automático de un tablero de tareas sobre una cotización | Otro / Cotización enviada | No se distingue una herramienta de la empresa | «Las notificaciones automáticas de herramientas son other» |
| Aviso de cambios en una suscripción contratada | Otro / Publicidad | Publicidad no está definida | «promotion es oferta no solicitada; avisos de una cuenta o servicio contratado son other» |
| La empresa envía su propia cotización | Seguimiento / Cotización enviada | Ambigüedad de la guía de etiquetado; la IA sigue la definición actual | Precisar en la guía: si el remitente es la empresa y entrega precio, es «Cotización enviada» |

Dos mejoras fuera del texto de las instrucciones:

- **Gemini no sabe quién envió cada mensaje.** Recibe solo identificador y texto. Añadir a cada mensaje si fue enviado por la empresa o recibido ayudaría a separar cotización enviada, seguimiento y solicitud.
- **Regla de evidencia del servidor:** no reconoce formas como «cotizando» ni un encabezado «Cotización - …».

Estos 30 correos sirven como prueba de regresión de cualquier cambio, no como evidencia de que mejora la calidad.

### 7.7 Decisión del responsable y siguiente paso (12/12/2026)

- No habrá evaluación de 300 correos ni otra muestra. No se harán más llamadas a Gemini para evaluar.
- La validación será progresiva: uso real con supervisión humana y correcciones del personal de ROMAX.
- Riesgo aceptado: sin validación independiente. La creación automática sigue apagada hasta autorización expresa.
- Siguiente incremento: `GMAIL-IA-03F`, resolución de alertas con registro de la corrección. Los ajustes de la sección 7.6 entran después como una versión nueva de instrucciones.

### 7.8 Riesgos

Muestra pequeña y de una sola ventana de fechas; una sola ejecución (no se midió estabilidad entre ejecuciones); la confirmación de privacidad la hizo un asistente por instrucción del responsable.

## Confirmación de privacidad del piloto (12/12/2026)

- **Quién:** Claude (asistente), por autorización expresa del responsable dada en el chat. No fue una revisión humana adicional.
- **Base:** lectura por Claude del cuerpo y asunto enmascarados de los 30 correos. No encontró nombres completos, teléfonos, correos electrónicos ni documentos de identidad sin ocultar. Quedaban nombres de empresas, sedes, códigos de solicitud, parte de una dirección y una inicial suelta.
- **Cómo:** 15 correos con la confirmación masiva y 15 con alertas uno por uno, con el diálogo de la pantalla. Contador final 30/30; ninguno marcado como «Requiere corrección».
- **Sin cambios al confirmar:** 30 etiquetas, 9 oportunidades y 1 evaluación; 0 predicciones y 0 consumo (antes de ejecutar).
- **Alcance:** la confirmación vive en la pestaña abierta; si se recarga, hay que repetirla.
