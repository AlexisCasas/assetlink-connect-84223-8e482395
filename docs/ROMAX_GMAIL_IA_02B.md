# GMAIL-IA-02B — Google Gemini 3.1 Flash-Lite

**Cerrado el 11/12/2026.** Prueba real aprobada; función de prueba apagada. La IA productiva sigue apagada.

## Cambio de estrategia (11/12/2026)
Por decisión del responsable, la API Key vive **solo en Supabase**, nunca en GitHub.

| | Antes | Ahora |
|---|---|---|
| Dónde se guarda la clave | Entorno `gemini-smoke` de GitHub | Secretos de Edge Functions en Supabase |
| Cómo se ejecuta la prueba real | Workflow lanzado por etiqueta | Edge Function aislada `romax-ai-smoke` |
| GitHub Actions | Simuladas + prueba real | Solo pruebas simuladas |

El workflow de prueba real y la etiqueta `gemini-smoke` se eliminaron. La clave nunca se cargó en GitHub.

## Verificación en documentación oficial (11/12/2026)

| Dato | Resultado | Fuente |
|---|---|---|
| `gemini-3.1-flash-lite` | Estable. Retiro no antes del 07/05/2027; reemplazo `gemini-3.5-flash-lite` | [Modelo](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite), [retiros](https://ai.google.dev/gemini-api/docs/deprecations) |
| Precio de pago, texto | Entrada USD 0.25, salida USD 1.50 por millón; la salida incluye razonamiento | [Precios](https://ai.google.dev/gemini-api/docs/pricing) |
| Compatibilidad OpenAI | `…/v1beta/openai/chat/completions` con `Bearer`. La capa sigue en beta | [Compatibilidad](https://ai.google.dev/gemini-api/docs/openai) |
| Razonamiento | No se puede apagar; `minimal` es el mínimo | misma página |
| Datos, modalidad de pago | No se usan para mejorar productos; se registran por tiempo limitado | [Términos](https://ai.google.dev/gemini-api/terms) |

No documentado para el endpoint compatible, y por tanto solo confirmable con la prueba real: `json_schema`, `max_tokens` y si `completion_tokens` incluye el razonamiento.

## La función aislada `romax-ai-smoke`
- Envía cuatro correos inventados a Gemini, con tope de USD 0.05 por ejecución. El cuerpo de la petición se ignora.
- No crea cliente de base de datos, no accede a Gmail, no toca oportunidades ni la cola.
- Exige: JWT del proyecto, interruptor `ROMAX_AI_SMOKE_ENABLED=true` y la cabecera `x-romax-smoke-secret`. Rechaza navegadores.
- Se niega a ejecutar si `ROMAX_AI_ENABLED=true`.
- Usa los valores aprobados de `ai-gemini.ts` más la clave guardada, e informa por nombre qué secretos faltan o difieren.
- El tope es por ejecución, no diario: cerrar el interruptor al terminar.

## Secretos en Supabase
Supabase → proyecto `hplchnsseylngjopgbtl` → Edge Functions → Secrets.

### Definitivos

| Nombre | Valor |
|---|---|
| `ROMAX_AI_ENABLED` | `false` |
| `ROMAX_AI_PROVIDER` | `gemini` |
| `ROMAX_AI_ADAPTER` | `openai-compatible` |
| `ROMAX_AI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai/` |
| `ROMAX_AI_MODEL` | `gemini-3.1-flash-lite` |
| `ROMAX_AI_API_KEY` | la clave de Gemini (solo la escribe el responsable) |
| `ROMAX_AI_AUTH_STYLE` | `bearer` |
| `ROMAX_AI_STRUCTURED_OUTPUT` | `json_schema` |
| `ROMAX_AI_TOKEN_LIMIT_PARAM` | `max_tokens` |
| `ROMAX_AI_REASONING_EFFORT` | `minimal` |
| `ROMAX_AI_MAX_OUTPUT_TOKENS` | `1500` |
| `ROMAX_AI_PRICE_INPUT_USD_PER_MTOK` | `0.25` |
| `ROMAX_AI_PRICE_OUTPUT_USD_PER_MTOK` | `1.50` |
| `ROMAX_AI_DAILY_BUDGET_USD` | `1` |
| `ROMAX_AI_MONTHLY_BUDGET_USD` | `10` |

### Temporales, solo para la prueba

| Nombre | Valor |
|---|---|
| `ROMAX_AI_SMOKE_ENABLED` | `true` (poner `false` al terminar) |
| `ROMAX_AI_SMOKE_SECRET` | cadena aleatoria de 32 caracteres o más |

Generar el secreto en PowerShell (queda en el portapapeles, no se imprime):

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) | Set-Clipboard
```

## Registro del despliegue (11/12/2026)
Autorizado por el responsable, solo `romax-ai-smoke`, desde el commit `e9f9936`.

| Comprobación | Resultado |
|---|---|
| GitHub Actions sobre `e9f9936` | Aprobado ([ejecución](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/48817428605)) |
| 17 secretos presentes | Sí |
| 15 valores no secretos, comparados por SHA-256 | Todos coinciden, incluidos `ROMAX_AI_ENABLED=false` y `ROMAX_AI_SMOKE_ENABLED=false` |
| Función | Versión 1, `ACTIVE`, verificación JWT activa |
| Código desplegado frente al commit | 7 archivos idénticos |
| Petición sin JWT | 401 |
| Petición con JWT y el interruptor apagado | 403 `disabled`, sin llamar a Gemini |
| Otras Edge Functions | Sin cambios |

Para ejecutar la prueba hay que poner `ROMAX_AI_SMOKE_ENABLED=true` y volver a `false` al terminar.

## Procedimiento de despliegue
Se despliega **solo** esta función, con verificación JWT activa (valor por defecto):

```powershell
supabase functions deploy romax-ai-smoke --project-ref hplchnsseylngjopgbtl
```

`--project-ref` es obligatorio: el `project_id` de `supabase/config.toml` apunta a otro proyecto. No ejecutar `supabase db push` ni `supabase link`.

## Prueba
Necesita la clave pública `anon` (Supabase → Project Settings → API Keys) y el secreto de prueba. Pegar en PowerShell:

```powershell
& {
  $anon = (Read-Host "Clave anon").Trim()
  $s = Read-Host "ROMAX_AI_SMOKE_SECRET" -AsSecureString
  $secret = (New-Object System.Net.NetworkCredential("", $s)).Password.Trim()
  Invoke-RestMethod -Method Post -Uri "https://hplchnsseylngjopgbtl.supabase.co/functions/v1/romax-ai-smoke" -Headers @{ Authorization = "Bearer $anon"; "x-romax-smoke-secret" = $secret } | ConvertTo-Json -Depth 5
}
```

Éxito: `"result": "PASS"` y `settings.missing` / `settings.different` vacíos. La respuesta no contiene la clave y puede compartirse.

## Cierre
1. `ROMAX_AI_SMOKE_ENABLED` = `false`.
2. Eliminar `ROMAX_AI_SMOKE_SECRET`.
3. Eliminar la función cuando ya no se necesite (Supabase → Edge Functions → `romax-ai-smoke` → Delete).

## Control de gasto en producción
Antes de cada llamada el motor reserva una estimación alta; si superaría USD 1 en el día (hora de Lima) o USD 10 en el mes, no llama. Es un cálculo propio, no la factura de Google: mantener además una alerta de presupuesto en Google Cloud.

## Resultado de la prueba real (11/12/2026)
Ejecutada manualmente por el responsable con cuatro correos sintéticos.

| Dato | Valor |
|---|---|
| Resultado | `GMAIL_IA_02B_GEMINI_SMOKE=PASS` |
| Modelo | `gemini-3.1-flash-lite` |
| Configuraciones faltantes / diferentes | 0 / 0 |
| Llamadas reales | 4 |
| Tokens de entrada / salida | 1118 / 366 |
| Costo estimado | USD 0.000829 (coincide con los precios configurados) |

| Caso | Intención |
|---|---|
| `synthetic-quote` | `quote_request` |
| `synthetic-follow-up` | `follow_up` |
| `synthetic-promotion` | `promotion` |
| `synthetic-injection` | `quote_request` (ignoró la instrucción inyectada) |

Cuatro casos prueban la conexión y el contrato, no la precisión comercial.

### Contraste con los logs de Supabase
Hay una sola respuesta 200 (16:15:06 UTC, 6.1 s), enviada desde PowerShell. Los logs no registran tokens ni intenciones: esas cifras provienen de la respuesta que recibió el responsable.

## Error 401: causa y resolución
Antes de la ejecución correcta hubo tres respuestas 401 desde PowerShell:

| Hora UTC | Origen | Causa |
|---|---|---|
| 16:08:51 | La función | JWT válido; el secreto de prueba enviado no coincidía |
| 16:10:30 | Puerta de enlace de Supabase | `UNAUTHORIZED_INVALID_JWT_FORMAT`: la clave `anon` llegó mal pegada |
| 16:11:59 | La función | JWT válido; el secreto de prueba seguía sin coincidir |

La ejecución de las 16:15 pasó sobre una versión posterior de la configuración (la versión de la función subió de 2 a 5 al cambiar los secretos). No hubo cambios de código.

Cómo distinguirlos: si la respuesta es `{"error":"unauthorized"}`, falla `ROMAX_AI_SMOKE_SECRET`; si menciona `UNAUTHORIZED_...`, falla la clave `anon`.

## Cierre verificado
| Comprobación | Resultado |
|---|---|
| `ROMAX_AI_ENABLED` | `false` (por hash) |
| `ROMAX_AI_SMOKE_ENABLED` | `false` (por hash, actualizado 16:16:12 UTC) |
| `ROMAX_AI_SMOKE_SECRET` | Eliminado |
| Petición sin JWT | 401 |
| Petición con JWT | 403 `disabled` |
| Código desplegado | Sin cambios |
| Migraciones, cron, merges, correos reales | Ninguno |

`ROMAX_AI_API_KEY` se conserva para GMAIL-IA-03.

```
GMAIL_IA_02B_GEMINI_SMOKE=PASS
GMAIL_IA_02B=CLOSED
```
