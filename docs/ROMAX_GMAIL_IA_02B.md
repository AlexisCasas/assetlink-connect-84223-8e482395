# GMAIL-IA-02B — Google Gemini 3.1 Flash-Lite

Preparado, sin conexión real todavía. Nada desplegado. La IA en producción queda apagada.

## Verificación en documentación oficial (11/12/2026)

| Dato | Resultado | Fuente |
|---|---|---|
| `gemini-3.1-flash-lite` | Estable. Retiro no antes del 07/05/2027; reemplazo `gemini-3.5-flash-lite` | [Modelo](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite), [retiros](https://ai.google.dev/gemini-api/docs/deprecations) |
| Precio de pago, texto | Entrada USD 0.25, salida USD 1.50 por millón; la salida **incluye razonamiento** | [Precios](https://ai.google.dev/gemini-api/docs/pricing) |
| Compatibilidad OpenAI | `…/v1beta/openai/chat/completions` con `Bearer`. La capa sigue en **beta** | [Compatibilidad](https://ai.google.dev/gemini-api/docs/openai) |
| Razonamiento | No se puede apagar; `reasoning_effort: minimal` es el mínimo | misma página |
| Datos, modalidad de pago | No se usan para mejorar productos; se registran por tiempo limitado (hasta 55 días) | [Términos](https://ai.google.dev/gemini-api/terms), [uso](https://ai.google.dev/gemini-api/docs/usage-policies) |
| Claves | Las nuevas son claves de autorización; las estándar sin restricción se rechazan | [Claves](https://ai.google.dev/gemini-api/docs/api-key) |

**No documentado para el endpoint compatible** y por tanto solo confirmable con la prueba real: `response_format` de tipo `json_schema`, el parámetro `max_tokens` y si `completion_tokens` incluye el razonamiento.

## Cambios en el adaptador
- `ROMAX_AI_REASONING_EFFORT` opcional.
- El costo usa `max(completion_tokens, total_tokens − prompt_tokens)`, para no omitir el razonamiento.
- Una clave inválida respondida con HTTP 400 pausa la cola sin gastar intentos.

## Primera prueba real (aislada: GitHub Actions, sin Supabase, sin Gmail)
Cuatro correos inventados, tope de USD 0.05.

1. En Google AI Studio (<https://aistudio.google.com/api-keys>) crea una clave en un proyecto **con facturación activa**. Recomendado: clave exclusiva para esta prueba, alerta de presupuesto en el proyecto y registro de solicitudes (logs) desactivado.
2. En GitHub: repositorio → Settings → Environments → New environment → nombre `gemini-smoke`. Activa *Required reviewers* y añádete.
3. En ese entorno: *Add environment secret* → nombre `ROMAX_AI_API_KEY` → pega la clave → *Add secret*.
4. Abre el PR de GMAIL-IA-02B y añade la etiqueta `gemini-smoke`.
5. En la pestaña Actions, abre la ejecución y aprueba (*Review deployments*).
6. Resultado esperado: `GMAIL_IA_02B_GEMINI_SMOKE=PASS`. Para repetir, quita y vuelve a poner la etiqueta.

## Secretos definitivos en Supabase (para cuando se autorice el despliegue)
Supabase → proyecto → Edge Functions → Secrets.

| Nombre | Valor |
|---|---|
| `ROMAX_AI_ENABLED` | `false` |
| `ROMAX_AI_PROVIDER` | `gemini` |
| `ROMAX_AI_ADAPTER` | `openai-compatible` |
| `ROMAX_AI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai/` |
| `ROMAX_AI_MODEL` | `gemini-3.1-flash-lite` |
| `ROMAX_AI_API_KEY` | tu clave (solo tú la escribes) |
| `ROMAX_AI_AUTH_STYLE` | `bearer` |
| `ROMAX_AI_STRUCTURED_OUTPUT` | `json_schema` |
| `ROMAX_AI_TOKEN_LIMIT_PARAM` | `max_tokens` |
| `ROMAX_AI_REASONING_EFFORT` | `minimal` |
| `ROMAX_AI_MAX_OUTPUT_TOKENS` | `1500` |
| `ROMAX_AI_PRICE_INPUT_USD_PER_MTOK` | `0.25` |
| `ROMAX_AI_PRICE_OUTPUT_USD_PER_MTOK` | `1.50` |
| `ROMAX_AI_DAILY_BUDGET_USD` | `1` |
| `ROMAX_AI_MONTHLY_BUDGET_USD` | `10` |

Cargarlos no activa nada: la función que los lee no está desplegada y `ROMAX_AI_ENABLED=false`.

## Control de gasto
Antes de cada llamada se reserva una estimación alta; si superaría USD 1 en el día (hora de Lima) o USD 10 en el mes, no se llama y el correo espera en cola. Es un cálculo propio, no la factura de Google: conviene mantener también una alerta de presupuesto en Google Cloud.
