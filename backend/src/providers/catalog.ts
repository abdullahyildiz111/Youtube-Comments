import type { AvailableModel, CatalogModel, ProviderId } from '../types.js';

export const DEFAULT_MODEL_ID = 'gemini:gemini-3.5-flash-lite';

const CATALOG: CatalogModel[] = [
  {
    id: 'gemini:gemini-3.5-flash-lite',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    description: 'Default Google model. Fast and inexpensive on the free tier.',
  },
  {
    id: 'gemini:gemini-2.5-flash-lite',
    provider: 'gemini',
    model: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash-Lite',
    description: 'Alternate Gemini Flash-Lite model.',
  },
  {
    id: 'gemini:gemini-2.5-flash',
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    description: 'Higher-quality Gemini Flash model.',
  },
  {
    id: 'openrouter:google/gemini-2.0-flash-lite-001',
    provider: 'openrouter',
    model: 'google/gemini-2.0-flash-lite-001',
    label: 'OpenRouter · Gemini Flash-Lite',
    description: 'Cheap Gemini-class model through OpenRouter.',
  },
  {
    id: 'openrouter:deepseek/deepseek-chat',
    provider: 'openrouter',
    model: 'deepseek/deepseek-chat',
    label: 'OpenRouter · DeepSeek Chat',
    description: 'DeepSeek through OpenRouter with one API key.',
  },
  {
    id: 'openrouter:meta-llama/llama-3.3-70b-instruct',
    provider: 'openrouter',
    model: 'meta-llama/llama-3.3-70b-instruct',
    label: 'OpenRouter · Llama 3.3 70B',
    description: 'Strong open model via OpenRouter.',
  },
  {
    id: 'deepseek:deepseek-chat',
    provider: 'deepseek',
    model: 'deepseek-chat',
    label: 'DeepSeek Chat',
    description: 'Direct DeepSeek API.',
  },
  {
    id: 'groq:llama-3.3-70b-versatile',
    provider: 'groq',
    model: 'llama-3.3-70b-versatile',
    label: 'Groq · Llama 3.3 70B',
    description: 'Fast Llama on Groq.',
  },
  {
    id: 'groq:llama-3.1-8b-instant',
    provider: 'groq',
    model: 'llama-3.1-8b-instant',
    label: 'Groq · Llama 3.1 8B',
    description: 'Very cheap and fast Groq model.',
  },
  {
    id: 'openai:gpt-4o-mini',
    provider: 'openai',
    model: 'gpt-4o-mini',
    label: 'OpenAI · GPT-4o mini',
    description: 'Inexpensive OpenAI mini model.',
  },
  {
    id: 'openai:gpt-4.1-mini',
    provider: 'openai',
    model: 'gpt-4.1-mini',
    label: 'OpenAI · GPT-4.1 mini',
    description: 'OpenAI mini-class model.',
  },
];

const BY_ID = new Map(CATALOG.map((model) => [model.id, model]));

export function providerEnvKey(provider: ProviderId): string {
  switch (provider) {
    case 'gemini':
      return 'GEMINI_API_KEY';
    case 'openrouter':
      return 'OPENROUTER_API_KEY';
    case 'deepseek':
      return 'DEEPSEEK_API_KEY';
    case 'groq':
      return 'GROQ_API_KEY';
    case 'openai':
      return 'OPENAI_API_KEY';
  }
}

export function readProviderApiKey(provider: ProviderId): string {
  return process.env[providerEnvKey(provider)]?.trim() ?? '';
}

export function isProviderConfigured(provider: ProviderId): boolean {
  return Boolean(readProviderApiKey(provider));
}

export function anyProviderConfigured(): boolean {
  return (
    isProviderConfigured('gemini') ||
    isProviderConfigured('openrouter') ||
    isProviderConfigured('deepseek') ||
    isProviderConfigured('groq') ||
    isProviderConfigured('openai')
  );
}

export function listCatalog(): CatalogModel[] {
  return [...CATALOG];
}

export function getCatalogModel(id: string): CatalogModel | undefined {
  return BY_ID.get(id);
}

export function listAvailableModels(): AvailableModel[] {
  return CATALOG.filter((model) => isProviderConfigured(model.provider)).map(
    (model) => ({ ...model, configured: true as const }),
  );
}

export function resolveDefaultModelId(): string {
  const configured = process.env.DEFAULT_AI_MODEL?.trim() || process.env.GEMINI_MODEL?.trim();
  if (configured) {
    if (BY_ID.has(configured)) return configured;
    const asGemini = `gemini:${configured}`;
    if (BY_ID.has(asGemini)) return asGemini;
  }

  const available = listAvailableModels();
  const preferred = available.find((model) => model.id === DEFAULT_MODEL_ID);
  if (preferred) return preferred.id;
  return available[0]?.id || DEFAULT_MODEL_ID;
}

export function resolveFallbackModelId(primaryId: string): string | null {
  const configured = process.env.AI_FALLBACK_MODEL?.trim();
  if (configured) {
    const normalized = BY_ID.has(configured)
      ? configured
      : BY_ID.has(`gemini:${configured}`)
        ? `gemini:${configured}`
        : null;
    if (normalized && normalized !== primaryId) {
      const model = BY_ID.get(normalized);
      if (model && isProviderConfigured(model.provider)) return normalized;
    }
  }

  const available = listAvailableModels().filter((model) => model.id !== primaryId);
  // Prefer a different provider so a Gemini quota hit can land on OpenRouter/etc.
  const otherProvider = available.find(
    (model) => model.provider !== getCatalogModel(primaryId)?.provider,
  );
  return otherProvider?.id ?? available[0]?.id ?? null;
}

export function assertAllowedModelId(modelId: string | undefined): CatalogModel | string {
  const id = modelId?.trim() || resolveDefaultModelId();
  const model = BY_ID.get(id);
  if (!model) return 'Choose a supported AI model.';
  if (!isProviderConfigured(model.provider)) {
    return `The ${model.label} provider is not configured on the server.`;
  }
  return model;
}
