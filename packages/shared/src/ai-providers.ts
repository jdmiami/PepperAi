import type {
  AiProviderId,
  AiProviderMeta,
  AiProvidersState,
  MiniBrowserBookmark
} from './types.js';

export const DEFAULT_AI_MODELS: Record<AiProviderId, string> = {
  gpuai: 'meta-llama/llama-3.3-70b-instruct',
  'chatgpt-account': 'chatgpt-web-subscription',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-sonnet-4-20250514',
  custom: 'llama3.2',
  'kid-safe-engine': 'builtin-v1'
};

export const AI_PROVIDER_META: Record<AiProviderId, AiProviderMeta> = {
  gpuai: {
    id: 'gpuai',
    name: 'GPU.ai Inference',
    shortName: 'GPU.ai',
    description:
      'High-speed open-weight Llama & Qwen inference on GPU.ai cloud with OpenAI-compatible API.',
    authMode: 'api-key',
    requiresApiKey: true,
    defaultModel: DEFAULT_AI_MODELS.gpuai,
    defaultBaseUrl: 'https://api.gpu.ai/v1',
    keyPrefixHint: 'gpu_...',
    portalUrl: 'https://gpu.ai',
    portalLabel: 'Open GPU.ai Dashboard',
    badgeLabel: 'Cloud GPU • Fast',
    accentColor: '#10B981',
    models: [
      { id: 'meta-llama/llama-3.3-70b-instruct', label: 'Llama 3.3 70B Instruct', note: 'Recommended' },
      { id: 'meta-llama/llama-3.1-8b-instruct', label: 'Llama 3.1 8B Instruct', note: 'Ultra-fast' },
      { id: 'Qwen/Qwen2.5-72B-Instruct', label: 'Qwen 2.5 72B Instruct', note: 'Great for coding' },
      { id: 'deepseek-ai/DeepSeek-R1-Distill-Llama-70B', label: 'DeepSeek R1 Distill 70B', note: 'Reasoning' }
    ]
  },
  'chatgpt-account': {
    id: 'chatgpt-account',
    name: 'ChatGPT Subscription Account',
    shortName: 'ChatGPT Login',
    description:
      'Sign in with your ChatGPT Plus, Team, or Free account in the built-in Mini Browser — persistent session cookies stay signed in on PepperAi OS.',
    authMode: 'web-subscription',
    requiresApiKey: false,
    defaultModel: DEFAULT_AI_MODELS['chatgpt-account'],
    portalUrl: 'https://chatgpt.com',
    portalLabel: 'Sign in at chatgpt.com',
    badgeLabel: 'Web Subscription',
    accentColor: '#10A37F',
    models: [
      { id: 'chatgpt-web-subscription', label: 'ChatGPT Web Subscription', note: 'Uses active ChatGPT login' },
      { id: 'gpt-4o-web', label: 'GPT-4o (ChatGPT Web)', note: 'Plus / Free tier' },
      { id: 'o4-mini-web', label: 'o4-mini (ChatGPT Web)', note: 'Reasoning mode' }
    ]
  },
  openai: {
    id: 'openai',
    name: 'OpenAI API',
    shortName: 'OpenAI',
    description:
      'Direct API key access to GPT-4o, GPT-4.1, and o4-mini for instant Pepper companion responses.',
    authMode: 'api-key',
    requiresApiKey: true,
    defaultModel: DEFAULT_AI_MODELS.openai,
    defaultBaseUrl: 'https://api.openai.com/v1',
    keyPrefixHint: 'sk-...',
    portalUrl: 'https://platform.openai.com/api-keys',
    portalLabel: 'Get OpenAI API Key',
    badgeLabel: 'API Key',
    accentColor: '#0F172A',
    models: [
      { id: 'gpt-4o-mini', label: 'GPT-4o mini', note: 'Recommended • Low cost' },
      { id: 'gpt-4o', label: 'GPT-4o', note: 'Flagship multimodal' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', note: 'Fast coding & chat' },
      { id: 'gpt-4.1', label: 'GPT-4.1', note: 'High accuracy' },
      { id: 'o4-mini', label: 'o4-mini', note: 'STEM & reasoning' }
    ]
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    description:
      'Fast, playful, and affordable Gemini 2.5 models from Google AI Studio with generous free tier.',
    authMode: 'api-key',
    requiresApiKey: true,
    defaultModel: DEFAULT_AI_MODELS.gemini,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    keyPrefixHint: 'AIza...',
    portalUrl: 'https://aistudio.google.com/apikey',
    portalLabel: 'Get Gemini API Key',
    badgeLabel: 'Free Tier Available',
    accentColor: '#2563EB',
    models: [
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', note: 'Recommended • Fast' },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', note: 'Deep reasoning' },
      { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', note: 'Lightweight' },
      { id: 'gemini-2.0-flash-lite', label: 'Gemini 2.0 Flash-Lite', note: 'Ultra low latency' }
    ]
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    description:
      'Thoughtful, warm, and safety-aligned Claude models for creative stories, homework, and coding.',
    authMode: 'api-key',
    requiresApiKey: true,
    defaultModel: DEFAULT_AI_MODELS.anthropic,
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    keyPrefixHint: 'sk-ant-...',
    portalUrl: 'https://console.anthropic.com/settings/keys',
    portalLabel: 'Get Claude API Key',
    badgeLabel: 'Safety Aligned',
    accentColor: '#D97706',
    models: [
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4', note: 'Recommended' },
      { id: 'claude-3-5-haiku-20241022', label: 'Claude 3.5 Haiku', note: 'Fast & affordable' },
      { id: 'claude-3-7-sonnet-20250219', label: 'Claude 3.7 Sonnet', note: 'Creative & code' },
      { id: 'claude-opus-4-20250514', label: 'Claude Opus 4', note: 'Top capability' }
    ]
  },
  custom: {
    id: 'custom',
    name: 'Custom OpenAI-Compatible',
    shortName: 'Custom / Ollama',
    description:
      'Connect Ollama on your LAN, OpenRouter, LM Studio, or any OpenAI-compatible chat completions endpoint.',
    authMode: 'openai-compatible',
    requiresApiKey: false,
    requiresBaseUrl: true,
    defaultModel: DEFAULT_AI_MODELS.custom,
    defaultBaseUrl: 'http://localhost:11434/v1',
    keyPrefixHint: 'sk-or-... (optional for local Ollama)',
    portalUrl: 'https://openrouter.ai/keys',
    portalLabel: 'OpenRouter API Keys',
    badgeLabel: 'BYO Endpoint',
    accentColor: '#7C3AED',
    models: [
      { id: 'llama3.2', label: 'llama3.2 (Ollama)', note: 'Local default' },
      { id: 'qwen2.5:14b', label: 'qwen2.5:14b (Ollama)', note: 'Local coding' },
      { id: 'openai/gpt-4o-mini', label: 'openai/gpt-4o-mini (OpenRouter)', note: 'OpenRouter' },
      { id: 'anthropic/claude-3.5-sonnet', label: 'anthropic/claude-3.5-sonnet (OpenRouter)', note: 'OpenRouter' },
      { id: 'google/gemini-2.5-flash', label: 'google/gemini-2.5-flash (OpenRouter)', note: 'OpenRouter' }
    ]
  },
  'kid-safe-engine': {
    id: 'kid-safe-engine',
    name: 'Pepper Built-in Kid-Safe Engine',
    shortName: 'Built-in Engine',
    description:
      'Zero-cost, zero-latency offline companion built into PepperAi OS — works even without an API key.',
    authMode: 'builtin',
    requiresApiKey: false,
    defaultModel: DEFAULT_AI_MODELS['kid-safe-engine'],
    badgeLabel: 'Always Ready • Free',
    accentColor: '#F04E23',
    models: [
      { id: 'builtin-v1', label: 'Pepper Built-in v1', note: 'Instant offline fallback' }
    ]
  }
};

export const AI_PROVIDER_LIST: AiProviderMeta[] = [
  AI_PROVIDER_META.gpuai,
  AI_PROVIDER_META['chatgpt-account'],
  AI_PROVIDER_META.openai,
  AI_PROVIDER_META.gemini,
  AI_PROVIDER_META.anthropic,
  AI_PROVIDER_META.custom,
  AI_PROVIDER_META['kid-safe-engine']
];

export function createDefaultAiProvidersState(
  activeProvider: AiProviderId = 'kid-safe-engine'
): AiProvidersState {
  return {
    activeProvider,
    providers: {
      gpuai: {
        configured: false,
        model: DEFAULT_AI_MODELS.gpuai,
        baseUrl: AI_PROVIDER_META.gpuai.defaultBaseUrl
      },
      'chatgpt-account': {
        configured: false,
        accountConnected: false,
        model: DEFAULT_AI_MODELS['chatgpt-account']
      },
      openai: {
        configured: false,
        model: DEFAULT_AI_MODELS.openai,
        baseUrl: AI_PROVIDER_META.openai.defaultBaseUrl
      },
      gemini: {
        configured: false,
        model: DEFAULT_AI_MODELS.gemini,
        baseUrl: AI_PROVIDER_META.gemini.defaultBaseUrl
      },
      anthropic: {
        configured: false,
        model: DEFAULT_AI_MODELS.anthropic,
        baseUrl: AI_PROVIDER_META.anthropic.defaultBaseUrl
      },
      custom: {
        configured: false,
        model: DEFAULT_AI_MODELS.custom,
        baseUrl: AI_PROVIDER_META.custom.defaultBaseUrl
      },
      'kid-safe-engine': {
        configured: true,
        model: DEFAULT_AI_MODELS['kid-safe-engine']
      }
    }
  };
}

export const DEFAULT_MINI_BROWSER_BOOKMARKS: MiniBrowserBookmark[] = [
  {
    id: 'chatgpt-login',
    title: 'ChatGPT Subscription Login',
    url: 'https://chatgpt.com',
    category: 'ai-login',
    description: 'Sign in with your ChatGPT Plus, Team, or Free account for persistent browser access.',
    requiresExternalAuthWindow: true,
    providerHint: 'chatgpt-account'
  },
  {
    id: 'gemini-api-keys',
    title: 'Google AI Studio — Gemini API Keys',
    url: 'https://aistudio.google.com/apikey',
    category: 'api-keys',
    description: 'Create and copy a Google Gemini API key (AIza...) to power Pepper replies.',
    requiresExternalAuthWindow: true,
    providerHint: 'gemini'
  },
  {
    id: 'openai-api-keys',
    title: 'OpenAI Platform API Keys',
    url: 'https://platform.openai.com/api-keys',
    category: 'api-keys',
    description: 'Generate an OpenAI API key (sk-...) for GPT-4o and GPT-4.1 inside PepperAi.',
    requiresExternalAuthWindow: true,
    providerHint: 'openai'
  },
  {
    id: 'anthropic-api-keys',
    title: 'Anthropic Console API Keys',
    url: 'https://console.anthropic.com/settings/keys',
    category: 'api-keys',
    description: 'Create a Claude API key (sk-ant-...) for Anthropic Claude models.',
    requiresExternalAuthWindow: true,
    providerHint: 'anthropic'
  },
  {
    id: 'gpuai-dashboard',
    title: 'GPU.ai Cloud & Inference Dashboard',
    url: 'https://gpu.ai',
    category: 'api-keys',
    description: 'Manage GPU.ai API keys, cloud gaming nodes, and Llama/Qwen inference.',
    requiresExternalAuthWindow: true,
    providerHint: 'gpuai'
  },
  {
    id: 'openrouter-keys',
    title: 'OpenRouter Keys',
    url: 'https://openrouter.ai/keys',
    category: 'api-keys',
    description: 'Get a single OpenAI-compatible API key for dozens of AI models via OpenRouter.',
    requiresExternalAuthWindow: true,
    providerHint: 'custom'
  },
  {
    id: 'github-repos',
    title: 'GitHub Repositories',
    url: 'https://github.com',
    category: 'games',
    description: 'Discover open-source games, apps, and creative tools to install into PepperAi VMs.',
    requiresExternalAuthWindow: true
  },
  {
    id: 'pepper-local-vault',
    title: 'PepperAi Local Key Vault',
    url: 'pepper://vault',
    category: 'vault',
    description: 'Encrypted parent-locked vault for portal logins, household passwords, and API key references.',
    requiresExternalAuthWindow: false
  }
];

export function detectProviderFromApiKey(key: string): AiProviderId | null {
  const trimmed = key.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith('AIza')) {
    return 'gemini';
  }
  if (trimmed.startsWith('sk-ant-')) {
    return 'anthropic';
  }
  if (trimmed.startsWith('sk-or-')) {
    return 'custom';
  }
  if (trimmed.startsWith('sk-')) {
    return 'openai';
  }
  if (trimmed.startsWith('gpu_') || trimmed.startsWith('gpuai_')) {
    return 'gpuai';
  }
  return null;
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return '••••••';
  }
  const prefixLen = Math.min(7, Math.max(3, Math.floor(trimmed.length / 5)));
  return `${trimmed.slice(0, prefixLen)}...${trimmed.slice(-4)}`;
}
