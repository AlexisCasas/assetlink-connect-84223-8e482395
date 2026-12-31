# ROMAX QUOTE-ASSIST-01: borrador técnico asistido con IA

Estado: **solo en el repositorio. No desplegado y apagado.** No se probó con un modelo real ni con
documentos reales.

## 1. Qué hace

En «Expediente de cotización», con las propuestas de documentos ya revisadas:

1. La persona pulsa «Generar borrador asistido».
2. El servidor lee, con la sesión de esa persona, solo las propuestas **aceptadas o corregidas** de la
   última lectura de cada adjunto.
3. Enmascara el texto, reserva presupuesto y hace **una** llamada al proveedor.
4. Valida la respuesta y devuelve líneas de alcance, partida, restricción, riesgo y dato faltante, cada
   una con su correo, archivo y página o celda.
5. La persona acepta, corrige o rechaza cada línea. Lo aprobado entra al borrador del análisis.
6. «Guardar análisis» crea una versión nueva con las RPC que ya existen.

El servidor no escribe en el análisis ni en la cotización. Nada se aprueba, emite ni envía solo.

## 2. Qué sale hacia el proveedor

| Sale | No sale |
|---|---|
| Referencia local (`P1`, `P2`…), tipo, texto, detalle, cantidad y unidad de cada propuesta revisada | Archivos, nombres de archivo, identificadores, ubicación, asunto, correo completo |
| Instrucciones y esquema de respuesta | Credenciales, precios del catálogo, historial de cotizaciones |

Antes de salir se enmascaran contactos y participantes (`mask.ts`) y se reemplazan por `[importe]` los
montos con moneda o etiqueta de precio. **Límites del enmascarado:** un nombre poco común escrito solo
puede pasar, los nombres de empresas se conservan y un número suelto, sin moneda ni etiqueta, no se
reconoce como importe.

## 3. Qué se acepta de la respuesta

| Regla | Resultado si no se cumple |
|---|---|
| Solo los campos del esquema | Se descarta la respuesta completa |
| Ningún importe con moneda | Se descarta la respuesta completa |
| Cada línea cita al menos una propuesta enviada | Se descarta la línea |
| Todo número del texto figura en sus fuentes | Se descarta la línea |
| Una propuesta respalda una sola partida | Se descarta la línea |
| Cantidad y unidad figuran en una fuente citada | Quedan vacías y se avisa |
| Fuentes con cantidades distintas | La cantidad queda vacía y se avisa |

## 4. Precios

La respuesta no tiene campo de precio y ninguna partida asistida trae tarifa ni recurso del catálogo.
La valorización sigue igual: `romax_decide_item_price` y `romax_save_quote_draft_v2` exigen un precio
confirmado por partida y, fuera de una simulación, rechazan tarifas no aprobadas o vencidas. Las
partidas sin precio se muestran como «Pendiente de precio» y bloquean el guardado de la cotización.

Las reglas existentes también permiten un **precio manual con motivo**. Este incremento no lo cambia.

## 5. Compuertas para enviar texto

`ROMAX_DOC_IA_04.md` §5.6 registra que hoy los documentos **no** pueden enviarse a un proveedor de IA.
Por eso, además de los interruptores, la base exige una autorización por organización:

| Compuerta | Estado |
|---|---|
| `ROMAX_QUOTE_ASSIST_ENABLED=true` en el servidor | No configurada |
| `ROMAX_AI_ENABLED=true` y configuración del proveedor (compartida con la clasificación de correo) | Sin cambios |
| Fila vigente en `romax_quote_assist_authorizations`, escrita por el propietario en SQL | No existe ninguna |
| `VITE_ROMAX_QUOTE_ASSIST_ENABLED=true`, junto con lectura revisada, origen documental y origen por línea | No configurada |

La autorización fija vencimiento, referencia de la decisión y presupuesto (máximo USD 1 por día y 10 por
mes). `romax_quote_assist_calls` registra quién, cuándo, modelo, versión de instrucciones, huella de la
entrada, tokens y costo; no guarda contenido.

**El presupuesto es independiente del de la clasificación de correo.** Los dos topes se suman; el monto
de la autorización debe elegirse para que el total siga dentro de lo aprobado.

## 6. Trazabilidad

Cada línea aplicada guarda en `source_reference` la propuesta principal, su revisión, la decisión
(aceptada o corregida), la versión de instrucciones y la fecha del correo. Las demás fuentes quedan
escritas en la especificación de la partida.

## 7. Límites conocidos

- El análisis se guarda con `source_type` manual; la huella de la IA está en los datos anteriores.
- Los rechazos y el texto original de una línea corregida no se guardan.
- Máximo 200 propuestas por pedido y el límite de caracteres de `ROMAX_AI_MAX_INPUT_CHARS`.
- No hay reintentos automáticos.

## 8. Activación

Cada paso requiere autorización expresa; ninguno se hizo.

1. Decidir si el texto de documentos puede enviarse al proveedor, con qué datos y qué presupuesto.
2. Aplicar `20261230130000_romax_quote_assist.sql`.
3. Desplegar `romax-quote-assist`.
4. Configurar los interruptores del servidor y de la web.
5. Insertar la autorización de la organización.
6. Probar con un documento ficticio antes de usar uno real.

Para apagar: revocar la autorización o quitar `ROMAX_QUOTE_ASSIST_ENABLED`. Para revertir la base:
`supabase/rollback/20261230130000_romax_quote_assist.sql`, que borra también el registro de llamadas.

## 9. Pruebas

| Archivo | Cubre |
|---|---|
| `tests/romax-document-quote-assist.test.ts` | Enmascarado, evidencia, importes inventados, idempotencia, origen |
| `supabase/functions/romax-quote-assist/handler.test.ts` | Compuertas, permisos y que nada salga ante un rechazo |
| `supabase/tests/romax_quote_assist.test.sql` | Autorización, presupuesto, aislamiento entre organizaciones y privilegios |
| `tests/ui/romax-quote-assist.test.tsx` | Aceptar, corregir, rechazar y aplicar |
