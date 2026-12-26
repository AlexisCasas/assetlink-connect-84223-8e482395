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
- Aún no está montado en `OpportunityAnalysisView`: falta decidir el proveedor y de dónde salen las fuentes reales (siguiente incremento, tras la autorización).

## Modelo, datos y consumo (propuesta; nada contratado ni enviado)
- **Modelo:** el que ya usa el piloto de clasificación, configurable por `ROMAX_AI_MODEL` (familia Gemini de nivel intermedio, salida JSON). Se evalúa primero con sintéticos; cambiar de modelo no cambia el contrato.
- **Recibiría:** correo de la solicitud y texto del documento autorizado, ya enmascarados, y hasta unas pocas líneas de antecedentes elegidos por una persona. No recibiría adjuntos binarios, precios, costos ni márgenes.
- **Estimación por análisis:** ≈6 000 tokens de entrada (24 000 caracteres como máximo ÷ 4) más ≈400 de instrucciones, y ≈2 000 de salida: **~8 500 tokens**. A 20 análisis diarios: ~170 000 tokens/día, ~5 millones al mes. El costo es esa cifra por la tarifa vigente del proveedor elegido; **no verificada aquí**, confirmar antes de decidir.
- **Condición previa:** autorización expresa de ROMAX (y del cliente cuando el documento sea suyo) para enviar contenido a un proveedor de IA. Hoy: no.

## Pruebas
`tests/romax-ai-assist.test.ts` (12 pruebas, datos ficticios, modelo simulado con respuestas honestas y hostiles). Cubren: citas literales, cita inventada, cantidades inventadas, antecedentes sin cantidad, precios descartados, instrucciones ocultas, JSON inválido, enmascarado y límites, borrador intacto sin decisiones, aceptar/corregir/rechazar sin precios ni duplicados.

## Activación futura y reversión
Bandera propuesta `VITE_ROMAX_AI_ASSIST_ENABLED` (no existe todavía; el panel no está montado). Reversión: borrar los tres archivos nuevos; no hay datos ni migraciones que deshacer.
