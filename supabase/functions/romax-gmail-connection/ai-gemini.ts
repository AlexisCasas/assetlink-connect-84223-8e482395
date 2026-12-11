// GMAIL-IA-02B: approved non-secret settings for Google Gemini through its OpenAI-compatible
// endpoint. The runtime reads secrets, not this file; it exists so the documented values are
// the tested values. Verified against Google's documentation on 2026-12-11.
export const GEMINI_SETTINGS: Readonly<Record<string, string>> = Object.freeze({
  ROMAX_AI_ENABLED: "false",
  ROMAX_AI_PROVIDER: "gemini",
  ROMAX_AI_ADAPTER: "openai-compatible",
  ROMAX_AI_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai/",
  ROMAX_AI_MODEL: "gemini-3.1-flash-lite",
  ROMAX_AI_AUTH_STYLE: "bearer",
  ROMAX_AI_STRUCTURED_OUTPUT: "json_schema",
  ROMAX_AI_TOKEN_LIMIT_PARAM: "max_tokens",
  // Thinking cannot be switched off on Gemini 3; this is its lowest level.
  ROMAX_AI_REASONING_EFFORT: "minimal",
  // Thinking tokens may count against this limit, so it leaves headroom.
  ROMAX_AI_MAX_OUTPUT_TOKENS: "1500",
  ROMAX_AI_PRICE_INPUT_USD_PER_MTOK: "0.25",
  ROMAX_AI_PRICE_OUTPUT_USD_PER_MTOK: "1.50",
  ROMAX_AI_DAILY_BUDGET_USD: "1",
  ROMAX_AI_MONTHLY_BUDGET_USD: "10",
});
