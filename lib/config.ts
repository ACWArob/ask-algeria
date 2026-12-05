/** Central configuration: model names and limits live here only. */
const HAIKU = "claude-haiku-5-5";
const SONNET = "claude-sonnet-5-5";

function configuredModel(value: string | undefined, fallback: typeof HAIKU | typeof SONNET) {
  return value === HAIKU || value === SONNET ? value : fallback;
}

export const MODELS = {
  /** Writes answers and translations. */
  answer: configuredModel(process.env.ANSWER_MODEL, HAIKU),
  /** Language detection + multilingual query expansion. */
  expand: HAIKU,
  /** Used if the answer model errors twice in a row. */
  fallback: configuredModel(process.env.FALLBACK_MODEL, SONNET),
};

export const LIMITS = {
  questionMaxChars: 1000,
  translateMaxChars: 20000,
  // Under Vercel's 4.5 MB request-body limit, so a too-big file gets our message, not the platform's error.
  uploadMaxBytes: 4 * 1024 * 1024,
  rateLimitPerMinute: Number(process.env.RATE_LIMIT_PER_MIN) || 20,
  topChunks: 8,
  answerMaxTokens: 1400,
  translateMaxTokens: 1800,
} as const;

export const COOKIE = {
  session: "aa_session",
  lang: "aa_lang",
  maxAgeSeconds: 60 * 60 * 24 * 7,
} as const;

export function isMock(): boolean {
  return process.env.MOCK_LLM === "1" || process.env.MOCK_LLM === "true";
}
