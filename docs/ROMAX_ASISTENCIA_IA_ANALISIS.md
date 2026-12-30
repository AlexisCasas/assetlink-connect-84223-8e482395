# ROMAX · Asistencia de IA para el análisis de cotizaciones (IA-ASIST-01)

Estado: **primer incremento, sin modelo conectado.** No llama a ningún proveedor, no guarda, no valoriza y no envía. Todo apagado por defecto.

## Qué hace este incremento
Un contrato y una barrera entre un modelo (cuando haya uno autorizado) y el análisis:

1. `buildAssistInput`: arma las fuentes (correo, documento autorizado, antecedentes históricos), enmascara correos, teléfonos y números largos, y limita el tamaño (6 000 caracteres por fuente, 24 000 en total, 12 fuentes).
2. `validateAssistOutput`: revisa lo que devuelva el modelo contra esas mismas fuentes.
   - Toda sugerencia necesita una **cita literal** de una fuente entregada; sin cita se descarta y se cuenta.
   - La **cantidad** solo sobrevive si el número está escrito en la cita del correo o del documento. De un antecedente histórico nunca sale una cantidad.
   - Cualquier campo de **precio, importe o total** que devuelva el modelo se descarta sin leerse; una descripción con un importe se rechaza.
   - Un dato faltante debe citar o indicar qué fuentes se revisaron.
   - Si una fuente contiene órdenes dirigidas al modelo («ignora las instrucciones…»), se avisa a la persona; el texto se trata solo como dato.
3. `AiAssistPanel`: muestra resumen, partidas, alcance y datos faltantes con su cita y origen (Correo / Documento autorizado / Antecedente histórico no vigente). Cada sugerencia se **acepta, corrige o rechaza**.
4. `applyDecisions`: solo agrega, sobre una **copia** del borrador, lo aceptado o corregido. No reemplaza texto ni cantidades existentes, no duplica, no asigna precio ni partida de catálogo. El origen queda escrito en la especificación («Sugerido por el asistente y aceptado por una persona. Origen: …»). Guardar sigue siendo el botón existente.

## Qué NO hace
- No llama a un modelo, no hay clave ni proveedor configurado.
- No usa precios históricos: aparecen solo como cita de referencia y «no vigentes». El precio final nace de `romax_item_price_decisions` (tarifa aprobada aplicable o ingreso manual con motivo), igual que hoy; las partidas nuevas nacen sin precio.
- No cambia migraciones, Gmail, Supabase ni Vercel. Sin migración: el origen del asistente va como texto, no como `source_reference`.
- (Actualizado en IA-ASIST-02: ahora sí está montado, ver abajo.)

## Modelo, datos y consumo (propuesta; nada contratado ni enviado)
- **Modelo:** el que ya usa el piloto de clasificación, configurable por `ROMAX_AI_MODEL` (familia Gemini de nivel intermedio, salida JSON). Se evalúa primero con sintéticos; cambiar de modelo no cambia el contrato.
- **Recibiría:** correo de la solicitud y texto del documento autorizado, ya enmascarados, y hasta unas pocas líneas de antecedentes elegidos por una persona. No recibiría adjuntos binarios, precios, costos ni márgenes.
- **Estimación por análisis:** ≈6 000 tokens de entrada (24 000 caracteres como máximo ÷ 4) más ≈400 de instrucciones, y ≈2 000 de salida: **~8 500 tokens**. A 20 análisis diarios: ~170 000 tokens/día, ~5 millones al mes. El costo es esa cifra por la tarifa vigente del proveedor elegido; **no verificada aquí**, confirmar antes de decidir.
- **Condición previa:** autorización expresa de ROMAX (y del cliente cuando el documento sea suyo) para enviar contenido a un proveedor de IA. Hoy: no.

## Pruebas
`tests/romax-ai-assist.test.ts` (12 pruebas, datos ficticios, modelo simulado con respuestas honestas y hostiles). Cubren: citas literales, cita inventada, cantidades inventadas, antecedentes sin cantidad, precios descartados, instrucciones ocultas, JSON inválido, enmascarado y límites, borrador intacto sin decisiones, aceptar/corregir/rechazar sin precios ni duplicados.

## Activación futura y reversión
Bandera propuesta `VITE_ROMAX_AI_ASSIST_ENABLED` (no existe todavía; el panel no está montado). Reversión: borrar los tres archivos nuevos; no hay datos ni migraciones que deshacer.

## IA-ASIST-02: pantalla y modelo configurable

**Pantalla** (`AiAssistLauncher`, bandera `VITE_ROMAX_AI_ASSIST_ENABLED`, apagada): en «Entender la solicitud» la persona escribe o pega el texto del correo y, si ROMAX lo autorizó, el del documento. Nada se lee solo del buzón ni de archivos. Ve **exactamente lo que se enviaría, ya enmascarado** (caracteres y tokens estimados), marca la confirmación de que ROMAX autorizó el envío y recién entonces se pide. La respuesta pasa por `validateAssistOutput` y se muestra en `AiAssistPanel` (aceptar/corregir/rechazar). «Agregar aceptadas al borrador» solo cambia el borrador en pantalla; guardar sigue siendo «Guardar nueva versión».

**Servidor** (`supabase/functions/romax-ai-assist`, `verify_jwt=true`): cerrada por defecto con dos interruptores independientes, `ROMAX_AI_ASSIST_ENABLED` y `ROMAX_AI_ASSIST_SEND_ENABLED` (revisión de privacidad). Además exige consentimiento en la solicitud y que quien llama pueda leer la solicitud comercial con su propia sesión (RLS). El modelo es configuración del propietario: `ROMAX_AI_ASSIST_BASE_URL` (https y con host en `ROMAX_AI_ASSIST_ALLOWED_HOSTS`), `ROMAX_AI_ASSIST_MODEL`, `ROMAX_AI_ASSIST_API_KEY` (secreto de Supabase, nunca en el repo) y `ROMAX_AI_ASSIST_MAX_OUTPUT_TOKENS`. Habla el formato `chat/completions` compatible con OpenAI, que ya usa el piloto con Gemini. El navegador no elige destino, modelo ni instrucciones; el servidor vuelve a enmascarar y limita; no guarda nada y solo registra conteos.

**Pruebas** (`tests/romax-ai-assist-function.test.ts`, 9 pruebas, proveedor simulado): cerrada por defecto, consentimiento, permiso por solicitud, host permitido, enmascarado, instrucciones fijas, registro sin texto ni claves, errores sin filtrar detalles y recorrido completo con descarte de precios.

**Estimación de costo** con los valores documentados en `GEMINI_SETTINGS` (0,25 USD y 1,50 USD por millón de tokens de entrada y salida, anotados el 2026-12-11; confirmar vigencia): ~6 400 tokens de entrada y ~2 000 de salida por análisis ≈ 0,0046 USD; a 20 análisis diarios ≈ 0,09 USD/día ≈ 2,8 USD/mes.

**Activar (nunca antes de la autorización por escrito de ROMAX):** secretos en Supabase, desplegar la función, `ROMAX_AI_ASSIST_ENABLED=true`, revisión de privacidad y luego `ROMAX_AI_ASSIST_SEND_ENABLED=true`; bandera de pantalla solo en Preview. **Apagar:** poner cualquiera de los interruptores en `false`.

**Pendiente:** fuentes automáticas (texto del correo ya guardado, evidencia del documento revisado y líneas históricas elegidas), que requieren decidir qué datos se envían.

## Demo en pantalla (datos ficticios, proveedor simulado)

`npx vite --config docs/demo/vite.demo.config.mjs` y abrir `http://127.0.0.1:5199/demo-asistente-ia.html`. Es solo de desarrollo (el build de producción solo compila `index.html`). Atraviesa la función real `createAssistHandler` y el validador real; el «proveedor» es un `fetch` simulado que no sale a internet. Recorrido verificado el 2026-12-26: se ve el texto enmascarado (`[correo]`, `[numero]`) antes de enviar; el servidor registra solo conteos; de 5 propuestas simuladas se descartó la de cita inventada, se quitó una cantidad que no figuraba en la fuente (120 m2), se descartó un precio del modelo y se avisó de la instrucción escondida en el documento; al aceptar 2 y agregarlas, el borrador quedó con cantidades literales, «sin precio», total S/ 0.00 y nada guardado.

## IA-ASIST-03: antecedentes históricos elegidos por la persona

El lanzador reutiliza la búsqueda histórica que ya existe (`rankHistory`, `classifyLines` y los cargadores de solo lectura de `historicalReferenceData`). Solo aparece si `VITE_ROMAX_HISTORY_REFERENCE_ENABLED` está encendida además de la del asistente.

- La persona busca, elige hasta 4 trabajos anteriores y marca, partida por partida (hasta 25 por trabajo), cuáles ve el asistente. Nada se elige solo.
- **Sale únicamente la descripción** de cada partida elegida, más el correlativo, el título y la fecha del trabajo. Nunca cantidades, unidades, precios, totales, costos, márgenes, notas de origen ni nombres de cliente o sede. Un importe escrito dentro de una descripción se reemplaza por «[importe]». Cada antecedente es una fuente de tipo `history` con la advertencia «no vigente».

- La vista previa muestra exactamente ese texto (el mismo que se envía) y cambiar cualquier fuente anula la confirmación.
- Las partidas sugeridas desde un antecedente quedan marcadas «Solo referencia histórica»; su cantidad y unidad se descartan; si mezclan correo y antecedente la cantidad solo vale si está en el correo. Toda sugerencia exige cita literal y decisión humana; al aceptarla entra sin precio, sin costo y con el origen en la especificación.
- No se duplica: una partida con la misma descripción y unidad que otra ya presente (incluidas las referencias agregadas a mano) se omite, y repetir las decisiones no agrega nada. Los totales con tarifas aprobadas no cambian.

Pruebas: `tests/romax-ai-assist-history.test.ts` (6, con proveedor simulado). Hallazgo corregido en esta etapa: el CI no ejecutaba `tests/romax-ai-assist-function.test.ts`; ahora ejecuta las tres suites del asistente.

### Estado de cada propuesta (panel)

Cada propuesta muestra su estado: **Pendiente**, **Aceptada/Corregida · falta agregar**, **Agregada al borrador**, **Ya existía; no se agregó** o **Rechazada**. Un resumen sobre la lista cuenta cada estado. Al pulsar «Agregar aceptadas» solo se envían las decisiones aún no aplicadas; lo ya agregado queda bloqueado en el panel, así que un segundo clic no duplica nada. Un resultado nuevo del asistente empieza limpio. Nada se guarda: el borrador sigue siendo local hasta «Guardar nueva versión».

## Demo de cotización asistida en Preview (2026-12-29)

Ruta `/demo-cotizacion-asistida`, solo en builds Preview de Vercel. `vite.config.ts` define `__ROMAX_PREVIEW_DEMO__` como `VERCEL_ENV === "preview"` al compilar (no hay variable que configurar); `main.tsx` importa la demo dinámicamente detrás de esa constante, así que en producción (y en local/CI) el código y sus textos no existen en el paquete. La demo reutiliza `AiAssistLauncher`, `AiAssistPanel`, el validador y `createAssistHandler` reales; el único "proveedor" es un `fetch` simulado en memoria. No usa Supabase ni red, no guarda ni envía, no conecta Gemini. Comprobaciones: `tests/romax-preview-demo.test.ts` (estáticas) y `scripts/qa/check-preview-demo-build.mjs` (compila production/development/sin variable/preview y busca marcadores), ambas en el workflow `romax-preview-demo.yml`. Captura del recorrido: `docs/demo/recorrido-cotizacion-asistida.png`.
