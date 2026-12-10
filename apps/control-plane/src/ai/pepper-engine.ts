import {
  AI_PROVIDER_META,
  CURATED_STORE_APPS,
  evaluateLaunchPolicy,
  evaluatePromptSafety,
  type AiProviderId,
  type AiProviderKeyStatus,
  type CatalogItem,
  type KidProfile,
  type PepperAskResponse,
  type PepperMood
} from '@pepperai/shared';
import type { HouseholdStore } from '../store.js';
import type { VmBroker } from '../providers/broker.js';
import {
  AppInstallerService,
  normalizeGithubSlug,
  type ExtendedInstallResult,
  type InstallAppRequest
} from '../installer/installer.js';

const LLM_TIMEOUT_MS = 5000;

export type PepperAskExtendedResponse = PepperAskResponse & {
  installResult?: ExtendedInstallResult;
};

export interface ProviderConnectionTestResult {
  providerId: AiProviderId;
  ok: boolean;
  latencyMs: number;
  message: string;
  status: AiProviderKeyStatus;
}

function matchCatalogIntent(prompt: string, catalog: CatalogItem[]): CatalogItem | undefined {
  const lower = prompt.toLowerCase();
  let best: { item: CatalogItem; score: number } | undefined;

  for (const item of catalog) {
    let score = 0;
    if (lower.includes(item.title.toLowerCase())) score += 10;
    if (lower.includes(item.id.replace(/-/g, ' '))) score += 8;
    for (const kw of item.keywords) {
      if (kw && lower.includes(kw.toLowerCase())) {
        score += kw.length > 4 ? 4 : 2;
      }
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { item, score };
    }
  }
  return best?.item;
}

function parseInstallIntent(prompt: string): InstallAppRequest | null {
  const trimmed = prompt.trim();
  const hasInstallVerb = /\b(install|add\s+web\s*app|add\s+app|add\s+game|clone\s+repo|download\s+app|get\s+app)\b/i.test(
    trimmed
  );
  if (!hasInstallVerb) {
    return null;
  }

  // 1. Explicit GitHub URL or github.com/owner/repo
  const ghUrlMatch = trimmed.match(
    /(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?)/i
  );
  if (ghUrlMatch) {
    const slug = normalizeGithubSlug(ghUrlMatch[1]);
    if (slug) {
      return { sourceType: 'github-repo', sourceRef: slug.fullName };
    }
  }

  // 2. Explicit Steam AppID or Steam Store URL
  const steamUrlMatch = trimmed.match(/https:\/\/store\.steampowered\.com\/app\/(\d{1,10})/i);
  if (steamUrlMatch) {
    return { sourceType: 'steam', sourceRef: steamUrlMatch[1] };
  }
  const steamIdMatch = trimmed.match(/\bsteam(?:\s+app(?:id)?|\s+game)?\s+#?(\d{1,10})\b/i);
  if (steamIdMatch) {
    return { sourceType: 'steam', sourceRef: steamIdMatch[1] };
  }

  // 3. Explicit Flatpak reverse-DNS ID
  const flatpakMatch = trimmed.match(/\bflatpak\s+([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){1,6})\b/i);
  if (flatpakMatch) {
    return { sourceType: 'flatpak', sourceRef: flatpakMatch[1] };
  }

  // 4. Explicit Winget package ID
  const wingetMatch = trimmed.match(/\bwinget\s+([A-Za-z0-9][A-Za-z0-9._-]{1,127})\b/i);
  if (wingetMatch) {
    return { sourceType: 'winget', sourceRef: wingetMatch[1] };
  }

  // 5. Explicit APT package
  const aptMatch = trimmed.match(/\bapt(?:-get)?\s+([a-z0-9][a-z0-9+.-]{0,127})\b/i);
  if (aptMatch) {
    return { sourceType: 'apt', sourceRef: aptMatch[1] };
  }

  // 6. Explicit Web App URL (https://... or http://localhost...)
  const webUrlMatch = trimmed.match(/\b(https?:\/\/[^\s"'<>]+)/i);
  if (webUrlMatch) {
    return { sourceType: 'web-app', sourceRef: webUrlMatch[1].replace(/[.,!?)}\]]+$/, '') };
  }

  // 7. Bare owner/repo slug after install/clone verb
  const slugMatch = trimmed.match(
    /\b(?:install|clone(?:\s+repo)?|add\s+(?:app|game))\s+([A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})\/[A-Za-z0-9._-]{1,100})\b/i
  );
  if (slugMatch) {
    const slug = normalizeGithubSlug(slugMatch[1]);
    if (slug) {
      return { sourceType: 'github-repo', sourceRef: slug.fullName };
    }
  }

  // 8. Curated Store App match (e.g., "install godot", "install krita", "install turbowarp")
  const lower = trimmed.toLowerCase();
  let bestStore: { app: CatalogItem; score: number } | undefined;
  for (const app of CURATED_STORE_APPS) {
    let score = 0;
    if (lower.includes(app.title.toLowerCase())) score += 10;
    if (lower.includes(app.id.replace(/^store-/, '').replace(/-/g, ' '))) score += 8;
    for (const kw of app.keywords) {
      if (kw.length >= 4 && lower.includes(kw.toLowerCase())) {
        score += 4;
      }
    }
    if (score > 0 && (!bestStore || score > bestStore.score)) {
      bestStore = { app, score };
    }
  }
  if (bestStore) {
    return { storeAppId: bestStore.app.id };
  }

  return null;
}

async function callOpenAiCompatible(params: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
}): Promise<{ ok: boolean; text?: string; status?: number; error?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.apiKey) {
      headers.Authorization = `Bearer ${params.apiKey}`;
    }
    const res = await fetch(`${params.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: params.model,
        max_tokens: params.maxTokens ?? 110,
        temperature: 0.7,
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userPrompt }
        ]
      }),
      signal: controller.signal
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: errBody.slice(0, 160) || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text ? { ok: true, text, status: res.status } : { ok: false, status: res.status, error: 'Empty model reply' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timeout);
  }
}

async function callGemini(params: {
  baseUrl?: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
}): Promise<{ ok: boolean; text?: string; status?: number; error?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  try {
    const root = (params.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
    const url = `${root}/models/${encodeURIComponent(params.model)}:generateContent?key=${encodeURIComponent(params.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: params.systemPrompt }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: params.userPrompt }]
          }
        ],
        generationConfig: {
          maxOutputTokens: params.maxTokens ?? 110,
          temperature: 0.7
        }
      }),
      signal: controller.signal
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: errBody.slice(0, 160) || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text)
      .filter((t): t is string => Boolean(t))
      .join('')
      .trim();
    return text ? { ok: true, text, status: res.status } : { ok: false, status: res.status, error: 'Empty Gemini reply' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timeout);
  }
}

async function callAnthropic(params: {
  baseUrl?: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
}): Promise<{ ok: boolean; text?: string; status?: number; error?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  try {
    const root = (params.baseUrl || 'https://api.anthropic.com/v1').replace(/\/$/, '');
    const res = await fetch(`${root}/messages`, {
      method: 'POST',
      headers: {
        'x-api-key': params.apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: params.model,
        max_tokens: params.maxTokens ?? 110,
        system: params.systemPrompt,
        messages: [{ role: 'user', content: params.userPrompt }]
      }),
      signal: controller.signal
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: errBody.slice(0, 160) || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = data.content
      ?.filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('')
      .trim();
    return text ? { ok: true, text, status: res.status } : { ok: false, status: res.status, error: 'Empty Claude reply' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timeout);
  }
}

export class PepperAiEngine {
  private readonly installer: AppInstallerService;

  constructor(
    private readonly store: HouseholdStore,
    private readonly broker: VmBroker,
    installer?: AppInstallerService
  ) {
    this.installer = installer ?? new AppInstallerService(store);
  }

  private async generateLlmReply(params: {
    prompt: string;
    profile: KidProfile;
    matchedApp?: CatalogItem;
    actionSummary: string;
    fallbackActionText?: string;
  }): Promise<{ text: string; source: AiProviderId } | null> {
    const aiState = this.store.getAiProvidersState();
    const activeProvider = aiState.activeProvider;
    const providerStatus = aiState.providers[activeProvider];
    const apiKey = this.store.secrets.getProviderKey(activeProvider);

    if (activeProvider === 'kid-safe-engine') {
      return null;
    }

    const systemPrompt = [
      `You are Pepper, a warm, upbeat, kid-friendly AI console companion inside PepperAi OS.`,
      `You are talking to ${params.profile.name} (age ${params.profile.age}, tier: ${params.profile.ageTier}).`,
      `Keep your reply to 1-2 short, joyful, easy-to-read sentences suitable for a TV console screen.`,
      `STRICT SAFETY: Never discuss violence, mature content, bypassing parental controls, or ask for personal info.`,
      `Context of what PepperAi OS is doing right now: ${params.actionSummary}`
    ].join(' ');

    if (activeProvider === 'chatgpt-account') {
      const bridgeUrl = providerStatus.baseUrl?.trim();
      if (apiKey || bridgeUrl) {
        const model =
          providerStatus.model && providerStatus.model !== 'chatgpt-web-subscription'
            ? providerStatus.model
            : 'gpt-4o-mini';
        const res = await callOpenAiCompatible({
          baseUrl: bridgeUrl || 'https://api.openai.com/v1',
          apiKey,
          model,
          systemPrompt,
          userPrompt: params.prompt
        });
        if (res.ok && res.text) {
          return { text: res.text, source: 'chatgpt-account' };
        }
      }

      const acctLabel = providerStatus.accountEmail
        ? `ChatGPT subscription (${providerStatus.accountEmail})`
        : 'ChatGPT subscription';
      const actionLine = params.fallbackActionText
        ? `${params.fallbackActionText} `
        : '';
      return {
        text: `${actionLine}Your ${acctLabel} is ready anytime in the Mini Browser ChatGPT portal, and I'm right here handling PepperAi OS launches and installs for you!`,
        source: 'chatgpt-account'
      };
    }

    if (activeProvider === 'gemini') {
      if (!apiKey) return null;
      const res = await callGemini({
        baseUrl: providerStatus.baseUrl,
        apiKey,
        model: providerStatus.model || AI_PROVIDER_META.gemini.defaultModel,
        systemPrompt,
        userPrompt: params.prompt
      });
      return res.ok && res.text ? { text: res.text, source: 'gemini' } : null;
    }

    if (activeProvider === 'openai') {
      if (!apiKey) return null;
      const res = await callOpenAiCompatible({
        baseUrl: providerStatus.baseUrl || 'https://api.openai.com/v1',
        apiKey,
        model: providerStatus.model || AI_PROVIDER_META.openai.defaultModel,
        systemPrompt,
        userPrompt: params.prompt
      });
      return res.ok && res.text ? { text: res.text, source: 'openai' } : null;
    }

    if (activeProvider === 'anthropic') {
      if (!apiKey) return null;
      const res = await callAnthropic({
        baseUrl: providerStatus.baseUrl,
        apiKey,
        model: providerStatus.model || AI_PROVIDER_META.anthropic.defaultModel,
        systemPrompt,
        userPrompt: params.prompt
      });
      return res.ok && res.text ? { text: res.text, source: 'anthropic' } : null;
    }

    if (activeProvider === 'gpuai') {
      if (!apiKey) return null;
      const res = await callOpenAiCompatible({
        baseUrl: providerStatus.baseUrl || process.env.GPUAI_API_BASE || 'https://api.gpu.ai/v1',
        apiKey,
        model: providerStatus.model || process.env.PEPPER_LLM_MODEL || AI_PROVIDER_META.gpuai.defaultModel,
        systemPrompt,
        userPrompt: params.prompt
      });
      return res.ok && res.text ? { text: res.text, source: 'gpuai' } : null;
    }

    if (activeProvider === 'custom') {
      const baseUrl = providerStatus.baseUrl?.trim();
      if (!baseUrl) return null;
      const res = await callOpenAiCompatible({
        baseUrl,
        apiKey,
        model: providerStatus.model || AI_PROVIDER_META.custom.defaultModel,
        systemPrompt,
        userPrompt: params.prompt
      });
      return res.ok && res.text ? { text: res.text, source: 'custom' } : null;
    }

    return null;
  }

  async testProviderConnection(providerId: AiProviderId): Promise<ProviderConnectionTestResult> {
    const started = Date.now();
    const aiState = this.store.getAiProvidersState();
    const status = aiState.providers[providerId];
    const meta = AI_PROVIDER_META[providerId];
    const apiKey = this.store.secrets.getProviderKey(providerId);

    let ok = false;
    let message = '';

    if (providerId === 'kid-safe-engine') {
      ok = true;
      message = 'Pepper Built-in Kid-Safe Engine is ready offline ($0/hr).';
    } else if (providerId === 'chatgpt-account') {
      if (apiKey || status.baseUrl?.trim()) {
        const model =
          status.model && status.model !== 'chatgpt-web-subscription' ? status.model : 'gpt-4o-mini';
        const res = await callOpenAiCompatible({
          baseUrl: status.baseUrl?.trim() || 'https://api.openai.com/v1',
          apiKey,
          model,
          systemPrompt: 'Reply with OK.',
          userPrompt: 'Ping',
          maxTokens: 12
        });
        ok = res.ok;
        message = res.ok
          ? `Connected via ChatGPT bridge (${model})!`
          : `ChatGPT bridge check failed: ${res.error || 'unreachable'}`;
      } else if (status.accountConnected) {
        ok = true;
        message = `ChatGPT Subscription connected${status.accountEmail ? ` (${status.accountEmail})` : ''} via persistent Mini Browser session.`;
      } else {
        ok = false;
        message = 'Sign in at chatgpt.com in the Mini Browser and mark ChatGPT Subscription connected.';
      }
    } else if (providerId === 'gemini') {
      if (!apiKey) {
        ok = false;
        message = 'No Gemini API key configured yet. Paste an AIza... key from Google AI Studio.';
      } else {
        const res = await callGemini({
          baseUrl: status.baseUrl,
          apiKey,
          model: status.model || meta.defaultModel,
          systemPrompt: 'Reply with OK.',
          userPrompt: 'Ping',
          maxTokens: 12
        });
        ok = res.ok;
        message = res.ok
          ? `Connected to Google Gemini (${status.model})!`
          : `Gemini connection check failed: ${res.error || 'unreachable'}`;
      }
    } else if (providerId === 'anthropic') {
      if (!apiKey) {
        ok = false;
        message = 'No Anthropic API key configured yet. Paste an sk-ant-... key from console.anthropic.com.';
      } else {
        const res = await callAnthropic({
          baseUrl: status.baseUrl,
          apiKey,
          model: status.model || meta.defaultModel,
          systemPrompt: 'Reply with OK.',
          userPrompt: 'Ping',
          maxTokens: 12
        });
        ok = res.ok;
        message = res.ok
          ? `Connected to Anthropic Claude (${status.model})!`
          : `Anthropic connection check failed: ${res.error || 'unreachable'}`;
      }
    } else if (providerId === 'openai' || providerId === 'gpuai') {
      if (!apiKey) {
        ok = false;
        message = `No API key configured for ${meta.name} yet.`;
      } else {
        const baseUrl =
          status.baseUrl ||
          (providerId === 'gpuai'
            ? process.env.GPUAI_API_BASE || 'https://api.gpu.ai/v1'
            : 'https://api.openai.com/v1');
        const res = await callOpenAiCompatible({
          baseUrl,
          apiKey,
          model: status.model || meta.defaultModel,
          systemPrompt: 'Reply with OK.',
          userPrompt: 'Ping',
          maxTokens: 12
        });
        ok = res.ok;
        message = res.ok
          ? `Connected to ${meta.name} (${status.model})!`
          : `${meta.name} check failed: ${res.error || 'unreachable'}`;
      }
    } else if (providerId === 'custom') {
      const baseUrl = status.baseUrl?.trim();
      if (!baseUrl) {
        ok = false;
        message = 'Set a Custom OpenAI-compatible Base URL (e.g. http://localhost:11434/v1) first.';
      } else {
        const res = await callOpenAiCompatible({
          baseUrl,
          apiKey,
          model: status.model || meta.defaultModel,
          systemPrompt: 'Reply with OK.',
          userPrompt: 'Ping',
          maxTokens: 12
        });
        ok = res.ok;
        message = res.ok
          ? `Connected to custom endpoint (${status.model})!`
          : `Custom endpoint check failed: ${res.error || 'unreachable'}`;
      }
    }

    const latencyMs = Date.now() - started;
    const updatedStatus = this.store.recordAiProviderTest(providerId, ok, message);
    return {
      providerId,
      ok,
      latencyMs,
      message,
      status: updatedStatus
    };
  }

  async ask(params: {
    kidId: string;
    prompt: string;
    autoLaunch?: boolean;
    inGameContext?: string;
  }): Promise<PepperAskExtendedResponse> {
    const household = this.store.getState();
    const profile = this.store.getProfile(params.kidId);
    if (!profile) {
      return {
        reply: "Hmm, I don't recognize that console profile yet! Pick your avatar on the login screen.",
        mood: 'curious',
        safety: { allowed: false, reason: 'Unknown profile' },
        llmSource: 'kid-safe-engine',
        suggestedFollowUps: ['Let’s draw a spaceship!', 'Build a volcano in Minecraft']
      };
    }

    // 1. Strict Kid-Safety Guard first (runs before ANY LLM, install, or VM action)
    const promptSafety = evaluatePromptSafety(params.prompt);
    if (!promptSafety.allowed) {
      this.store.addActivity({
        kidId: profile.id,
        kidName: profile.name,
        kind: 'safety-guard',
        summary: `Blocked unsafe prompt from ${profile.name} and redirected safely.`,
        flagged: true
      });
      return {
        reply: promptSafety.kidFriendlyMessage!,
        mood: 'gentle-guard',
        safety: promptSafety,
        llmSource: 'kid-safe-engine',
        suggestedFollowUps: ['Launch Pepper Pixel Sketch', 'Play Astro Math Rocket', 'Build a castle in Minecraft']
      };
    }

    // 2. In-game Guide-button co-pilot question (don't tear down active session)
    if (params.inGameContext) {
      const fallback = `Great question while playing ${params.inGameContext}, ${profile.name}! Try breaking your goal into one small step at a time—and press Save & Sleep whenever you're ready to keep your progress safe in the cloud!`;
      const actionSummary = `The kid is currently inside ${params.inGameContext} and pressed the Guide button to ask for a tip or help.`;
      const llm = await this.generateLlmReply({
        prompt: params.prompt,
        profile,
        actionSummary,
        fallbackActionText: fallback
      });
      this.store.addActivity({
        kidId: profile.id,
        kidName: profile.name,
        kind: 'pepper-chat',
        summary: `Asked Pepper in-game overlay while in ${params.inGameContext}`
      });
      return {
        reply: llm?.text || fallback,
        mood: 'happy',
        safety: { allowed: true },
        llmSource: llm?.source || 'kid-safe-engine',
        suggestedFollowUps: ['Give me a creative idea', 'How much time do I have left?']
      };
    }

    // 3. Natural-Language Dynamic Install Intent Routing (GitHub repos, Store apps, Steam, Flatpak, Web Apps)
    const installIntent = parseInstallIntent(params.prompt);
    if (installIntent) {
      try {
        const installResult = await this.installer.installApp({
          ...installIntent,
          kidId: profile.id,
          isParentInitiated: profile.ageTier === 'parent'
        });

        if (installResult.status === 'pending-approval') {
          return {
            reply: installResult.message,
            mood: 'gentle-guard',
            safety: installResult.safety,
            approvalRequest: installResult.approvalRequest,
            installResult,
            llmSource: 'kid-safe-engine',
            suggestedFollowUps: [
              'Open Pepper Pixel Sketch (Free)',
              'Install TurboWarp Scratch Studio',
              'Play Astro Math Rocket'
            ]
          };
        }

        if (installResult.status === 'blocked' || !installResult.installed || !installResult.app) {
          return {
            reply: installResult.message,
            mood: 'gentle-guard',
            safety: installResult.safety,
            installResult,
            llmSource: 'kid-safe-engine',
            suggestedFollowUps: ['Install Godot Engine 4', 'Open Scratch & Python Lab']
          };
        }

        const installedApp = installResult.app;
        const fallbackInstallReply = `Woohoo, ${profile.name}! I just installed ${installedApp.title} (${installedApp.badgeLabel}) right onto your PepperAi shelf—tap it anytime or tell me to launch it!`;
        const llm = await this.generateLlmReply({
          prompt: params.prompt,
          profile,
          matchedApp: installedApp,
          actionSummary: `Installed ${installedApp.title} (${installedApp.badgeLabel}) onto the console library.`,
          fallbackActionText: fallbackInstallReply
        });

        return {
          reply: llm?.text || fallbackInstallReply,
          mood: 'excited',
          safety: { allowed: true },
          recommendedApp: installedApp,
          installResult,
          llmSource: llm?.source || 'kid-safe-engine',
          suggestedFollowUps: [`Launch ${installedApp.title}`, 'Open App & Repo Store']
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Could not install that app right now.';
        return {
          reply: `Hmm, I couldn't install that one yet: ${errMsg}`,
          mood: 'curious',
          safety: { allowed: false, reason: errMsg },
          llmSource: 'kid-safe-engine',
          suggestedFollowUps: ['Open App & Repo Store', 'Install Godot Engine 4']
        };
      }
    }

    // 4. Smart 3-Tier Intent Routing across BOTH built-in PEPPER_CATALOG and household.installedApps
    const fullCatalog = this.store.getAllCatalogItems();
    const matched = matchCatalogIntent(params.prompt, fullCatalog);
    if (matched) {
      const policy = evaluateLaunchPolicy({
        profile,
        app: matched,
        monthlySpendUsd: household.monthlySpendUsd,
        monthlyBudgetCapUsd: household.monthlyBudgetCapUsd
      });

      if (!policy.allowed) {
        let approvalRequest;
        if (policy.requiresParentApproval) {
          approvalRequest = this.store.createApprovalRequest({
            kidId: profile.id,
            kidName: profile.name,
            appId: matched.id,
            appTitle: matched.title,
            computeTier: matched.computeTier,
            requestedReason: `${profile.name} asked Pepper: "${params.prompt.slice(0, 120)}"`,
            kind: 'launch'
          });
        }
        return {
          reply: policy.kidFriendlyMessage!,
          mood: 'gentle-guard',
          safety: policy,
          recommendedApp: matched,
          approvalRequest,
          llmSource: 'kid-safe-engine',
          suggestedFollowUps: ['Open Pepper Pixel Sketch (Free)', 'Play Minecraft Worlds', 'Code in Scratch Lab']
        };
      }

      const session =
        params.autoLaunch !== false ? await this.broker.startSession(profile, matched) : undefined;

      const tierExplain =
        matched.webAppUrl
          ? 'opening the instant browser web app for free'
          : matched.computeTier === 'tier0-local'
            ? 'running right in local RAM for free'
            : matched.guestOs === 'windows'
              ? 'waking up a turbo Windows GPU cloud console with Moonlight'
              : matched.computeTier === 'tier2-linux-gpu'
                ? 'powering up a Linux GPU cloud node on GPU.ai'
                : 'spinning up a speedy Linux Cloud VM over WebRTC';

      const fallbackReply = `Awesome idea, ${profile.name}! I'm transferring your ${matched.title} loading files into RAM and ${tierExplain}—let's play a quick warm-up trivia while your world loads!`;
      const llm = await this.generateLlmReply({
        prompt: params.prompt,
        profile,
        matchedApp: matched,
        actionSummary: `Launching ${matched.title} (${matched.badgeLabel}) by ${tierExplain}.`,
        fallbackActionText: fallbackReply
      });

      const mood: PepperMood = matched.computeTier === 'tier0-local' ? 'excited' : 'downloading';

      return {
        reply: llm?.text || fallbackReply,
        mood,
        safety: { allowed: true },
        recommendedApp: matched,
        session,
        llmSource: llm?.source || 'kid-safe-engine',
        suggestedFollowUps: ['Let’s build something huge!', 'Ask Pepper a riddle']
      };
    }

    // 5. General joyful conversation with helpful suggestions
    const fallbackGeneral = `Hey ${profile.name}! I'm Pepper, your cloud console buddy! Tell me what you feel like doing—we can draw a comic hero in local RAM, install a new game or GitHub repo, or fire up a Cloud GPU for Minecraft Worlds!`;
    const actionSummary = `No specific app matched yet; chat warmly and suggest fun activities on PepperAi (Pixel Sketch, Astro Math Rocket, Scratch Lab, Minecraft Worlds, or installing a new game/repo).`;
    const llm = await this.generateLlmReply({
      prompt: params.prompt,
      profile,
      actionSummary,
      fallbackActionText: fallbackGeneral
    });

    this.store.addActivity({
      kidId: profile.id,
      kidName: profile.name,
      kind: 'pepper-chat',
      summary: `Chatted with Pepper: "${params.prompt.slice(0, 80)}"`
    });

    return {
      reply: llm?.text || fallbackGeneral,
      mood: 'happy',
      safety: { allowed: true },
      llmSource: llm?.source || 'kid-safe-engine',
      suggestedFollowUps: [
        'Build a volcano in Minecraft!',
        'Let’s draw a spaceship',
        'Install Godot Engine 4',
        'Open Scratch & Python Lab'
      ]
    };
  }
}
