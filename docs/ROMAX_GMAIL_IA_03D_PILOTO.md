# GMAIL-IA-03D: piloto de 30 correos reales (propuesta)

**Fecha:** 11/12/2026 · **Estado:** propuesta, **no ejecutada**. Requiere aprobación.

## 1. Para qué sirve

Comprobar, con correos reales y sin ningún efecto comercial, si Gemini reconoce las solicitudes de
cotización, y ajustar las instrucciones antes de la evaluación de 300 correos (`03E`). El piloto
**no da un veredicto**: su resultado figura como «no concluyente» por diseño.

## 2. Qué ocurre

1. Se crea una evaluación «piloto» con un rango de fechas pasado.
2. El sistema toma una muestra de 30 conversaciones: 10 probables solicitudes, 6 comerciales de otro
   tipo, 10 no comerciales y 4 casos difíciles.
3. Una persona etiqueta los 30 **sin ver la respuesta de la IA**.
4. Se ejecuta la IA y se comparan ambos criterios y las reglas actuales.
5. Se revisan los desacuerdos y se cierra.

No crea ni modifica oportunidades, alertas ni la cola. Gmail se usa solo en lectura.

## 3. Qué se envía a Google

Asunto y texto de la conversación, ocultando enlaces, correos, teléfonos, DNI, RUC y cuentas.
**Los nombres de personas y empresas no se ocultan**, y tampoco las direcciones físicas ni los
importes. No se envían adjuntos.

## 4. Costo

Estimado: menos de USD 0,20 para los 30. La base impide superar USD 2 en total para la evaluación.

## 5. Decisiones necesarias

| # | Decisión | Sugerencia |
| --- | --- | --- |
| D4 | ¿Pueden enviarse nombres de personas y empresas a Gemini? | Sí, solo si la clave pertenece a un proyecto de Google con facturación activa; confirmar en sus condiciones que ese contenido no se usa para entrenar |
| — | Rango de fechas | Los últimos 3 meses cerrados |
| — | Quién etiqueta | Quien hoy decide qué correo es una solicitud de cotización (unos 45 minutos) |

## 6. Activación (tras la aprobación)

1. Supabase → Edge Functions → Secrets: `ROMAX_AI_SHADOW_ENABLED` = `true`. Lo hace el responsable.
2. `ROMAX_AI_ENABLED` se mantiene en `false`: el modo sombra tiene su propio interruptor y **sí llama
   a Gemini** aunque ese siga apagado.
3. Oportunidades → «Evaluación IA» → «Nueva evaluación» → Piloto.

La configuración del proveedor quedó comprobada en 02B (ningún ajuste faltante ni diferente).

## 7. Criterios para pasar a 03E

- Los 30 correos etiquetados y clasificados.
- Al menos 98 % de respuestas válidas (como máximo 0 inválidas en 30).
- Ninguna solicitud real marcada para descartar.
- Cada desacuerdo revisado y, si procede, instrucciones ajustadas.
- Gasto dentro del límite.
- Datos comerciales sin cambios.

## 8. Detener y revertir

`ROMAX_AI_SHADOW_ENABLED` = `false` tiene efecto inmediato. Las etiquetas se conservan. Los extractos
de evidencia se eliminan 30 días después de cerrar la evaluación (90 como máximo).
