export type AskAiModelProvider = 'gemini' | 'glm';

export const DEFAULT_ASK_AI_MODEL = 'gemini-2.5-flash-lite';
export const DEFAULT_ASK_AI_GEMINI_MODEL = DEFAULT_ASK_AI_MODEL;

export const ASK_AI_MODELS = [
  {
    id: 'gemini-2.5-flash-lite',
    provider: 'gemini',
    label: 'Gemini Flash-Lite',
    description: 'Fastest, lowest cost',
  },
  {
    id: 'gemini-2.5-flash',
    provider: 'gemini',
    label: 'Gemini Flash',
    description: 'Balanced reasoning',
  },
  {
    id: 'gemini-2.5-pro',
    provider: 'gemini',
    label: 'Gemini Pro',
    description: 'Best for hard questions',
  },
  {
    id: 'glm-flash',
    provider: 'glm',
    label: 'GLM Flash',
    description: 'Open-weight model (set GLM_MODEL_ID)',
  },
  {
    // The evaluation judge. Since Dec 1, 2026 Google serves gemini-2.5-flash requests with this
    // model, so naming it directly keeps the judge of earlier runs while saying what it is.
    id: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    label: 'Gemini 3.5 Flash-Lite',
    description: 'Evaluation judge',
    pickable: false,
  },
] as const;

/** Models offered in the app's model picker; the rest are for the eval harness only. */
export const ASK_AI_PICKER_MODELS = ASK_AI_MODELS.filter((model) => !('pickable' in model) || model.pickable);

export const ASK_AI_GEMINI_MODELS = ASK_AI_MODELS.filter((model) => model.provider === 'gemini');

export type AskAiModel = (typeof ASK_AI_MODELS)[number]['id'];
export type AskAiGeminiModel = Extract<AskAiModel, `gemini-${string}`>;

export function normalizeAskAiModel(
  value: unknown,
  fallback: AskAiModel = DEFAULT_ASK_AI_MODEL
): AskAiModel {
  return ASK_AI_MODELS.some((model) => model.id === value)
    ? (value as AskAiModel)
    : fallback;
}

export function normalizeAskAiGeminiModel(
  value: unknown,
  fallback: AskAiGeminiModel = DEFAULT_ASK_AI_GEMINI_MODEL
): AskAiGeminiModel {
  const normalized = normalizeAskAiModel(value, fallback);
  return normalized.startsWith('gemini-') ? (normalized as AskAiGeminiModel) : fallback;
}

export function getAskAiModelConfig(modelId: AskAiModel) {
  return ASK_AI_MODELS.find((model) => model.id === modelId) || ASK_AI_MODELS[0];
}

export function getAskAiModelLabel(modelId: AskAiModel) {
  return getAskAiModelConfig(modelId).label || modelId;
}

export function getAskAiGeminiModelLabel(modelId: AskAiGeminiModel) {
  return getAskAiModelLabel(modelId);
}
