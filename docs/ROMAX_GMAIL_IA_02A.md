# GMAIL-IA-02A — Adaptador universal de IA

Independiente del proveedor. Ningún proveedor real conectado y ninguna API Key introducida; todas las pruebas usan HTTP simulado.

## Piezas
- `ai-provider.ts`: interfaz `Adapter` (construir petición, leer respuesta) y un primer adaptador `openai-compatible`. Un proveedor con otro contrato se añade como un adaptador más.
- `romax_gmail_ai_usage`: consumo y costo por llamada. El costo se **reserva antes** de llamar, bajo bloqueo, para que dos workers no superen el límite a la vez.
- `romax_gmail_ai_release`: pausa sin gastar intentos.

## Configuración (secretos del backend; el responsable los carga en Supabase, nunca en el chat ni en Git)

| Variable | Obligatoria | Valor / defecto |
|---|---|---|
| `ROMAX_AI_ENABLED` | sí | `true` para activar |
| `ROMAX_AI_PROVIDER` | sí | nombre corto, `a-z0-9_-` |
| `ROMAX_AI_BASE_URL` | sí | `https://…` |
| `ROMAX_AI_MODEL` | sí | identificador del modelo |
| `ROMAX_AI_API_KEY` | sí | secreto |
| `ROMAX_AI_PRICE_INPUT_USD_PER_MTOK` | sí | precio por millón de tokens de entrada |
| `ROMAX_AI_PRICE_OUTPUT_USD_PER_MTOK` | sí | precio por millón de tokens de salida |
| `ROMAX_AI_DAILY_BUDGET_USD` | sí | límite diario (día de Lima) |
| `ROMAX_AI_MONTHLY_BUDGET_USD` | sí | límite mensual |
| `ROMAX_AI_ADAPTER` | no | `openai-compatible` |
| `ROMAX_AI_PATH` | no | `/chat/completions` |
| `ROMAX_AI_AUTH_STYLE` | no | `bearer` o `header` |
| `ROMAX_AI_AUTH_HEADER` | si `header` | nombre de la cabecera |
| `ROMAX_AI_STRUCTURED_OUTPUT` | no | `json_schema`, `json_object` o `none` |
| `ROMAX_AI_TOKEN_LIMIT_PARAM` | no | `max_tokens` o `max_completion_tokens` |
| `ROMAX_AI_TEMPERATURE` | no | no se envía |
| `ROMAX_AI_TIMEOUT_MS` | no | 30000 |
| `ROMAX_AI_MAX_RETRIES` | no | 1 (máximo 2) |
| `ROMAX_AI_MAX_OUTPUT_TOKENS` | no | 800 |
| `ROMAX_AI_MAX_INPUT_CHARS` | no | 24000 |

Falta cualquier obligatoria → no hay clasificador: los correos solo se encolan.

## Errores

| Respuesta | Efecto |
|---|---|
| Límite de gasto alcanzado | Pausa, sin llamar |
| 401, 402, 403, 404, 429 | Pausa, sin gastar intentos |
| 5xx, red, tiempo agotado | Reintento acotado; luego cola con espera creciente |
| Rechazo, respuesta cortada o no JSON | Intento fallido; tras 5, alerta para una persona |

## Límites conocidos
- El costo es un cálculo propio con los precios configurados, no la factura del proveedor. Conviene fijar además un tope en la cuenta del proveedor.
- El texto del correo se envía al proveedor configurado: revisar su política de retención y privacidad antes de activarlo.
- La precisión de clasificación no está medida: requiere correos reales y autorización.
