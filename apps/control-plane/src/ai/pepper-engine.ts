import {
  PEPPER_CATALOG,
  evaluateLaunchPolicy,
  evaluatePromptSafety,
  type CatalogItem,
  type KidProfile,
  type PepperAskResponse,
  type PepperMood
} from '@pepperai/shared';
import type { HouseholdStore } from '../store.js';
import type { VmBroker } from '../providers/broker.js';

function matchCatalogIntent(prompt: string): CatalogItem | undefined {
  const lower = prompt.toLowerCase();
  let best: { item: CatalogItem; score: number } | undefined;

  for (const item of PEPPER_CATALOG) {
    let score = 0;
    if (lower.includes(item.title.toLowerCase())) score += 10;
    if (lower.includes(item.id.replace(/-/g, ' '))) score += 8;
    for (const kw of item.keywords) {
      if (lower.includes(kw)) score += kw.length > 4 ? 4 : 2;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { item, score };
    }
  }
  return best?.item;
}

async function generateLlmReplyIfAvailable(params: {
  prompt: string;
  profile: KidProfile;
  matchedApp?: CatalogItem;
  actionSummary: string;
}): Promise<{ text: string; source: PepperAskResponse['llmSource'] } | null> {
  const provider = (process.env.PEPPER_LLM_PROVIDER || 'gpuai').toLowerCase();
  const systemPrompt = [
    `You are Pepper, a warm, upbeat, kid-friendly AI console companion inside PepperAi OS.`,
    `You are talking to ${params.profile.name} (age ${params.profile.age}, tier: ${params.profile.ageTier}).`,
    `Keep your reply to 1-2 short, joyful, easy-to-read sentences suitable for a TV console screen.`,
    `STRICT SAFETY: Never discuss violence, mature content, bypassing parental controls, or ask for personal info.`,
    `Context of what PepperAi OS is doing right now: ${params.actionSummary}`
  ].join(' ');

  try {
    if (provider === 'gpuai' && process.env.GPUAI_API_KEY) {
      const base = (process.env.GPUAI_API_BASE || 'https://api.gpu.ai/v1').replace(/\/$/, '');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.GPUAI_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: process.env.PEPPER_LLM_MODEL || 'meta-llama/llama-3.3-70b-instruct',
          max_tokens: 90,
          temperature: 0.7,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: params.prompt }
          ]
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (res.ok) {
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) return { text, source: 'gpuai' };
      }
    }

    if (provider === 'openai' && process.env.OPENAI_API_KEY) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: process.env.PEPPER_LLM_MODEL || 'gpt-4o-mini',
          max_tokens: 90,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: params.prompt }
          ]
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (res.ok) {
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) return { text, source: 'openai' };
      }
    }
  } catch {
    // Instant zero-latency fallback to Kid-Safe Engine
  }

  return null;
}

export class PepperAiEngine {
  constructor(
    private readonly store: HouseholdStore,
    private readonly broker: VmBroker
  ) {}

  async ask(params: {
    kidId: string;
    prompt: string;
    autoLaunch?: boolean;
    inGameContext?: string;
  }): Promise<PepperAskResponse> {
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

    // 1. Strict Kid-Safety Guard first (runs before ANY LLM or VM action)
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
      const actionSummary = `The kid is currently inside ${params.inGameContext} and pressed the Guide button to ask for a tip or help.`;
      const llm = await generateLlmReplyIfAvailable({
        prompt: params.prompt,
        profile,
        actionSummary
      });
      const fallback = `Great question while playing ${params.inGameContext}, ${profile.name}! Try breaking your goal into one small step at a time—and press Save & Sleep whenever you're ready to keep your progress safe in the cloud!`;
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

    // 3. Smart 3-Tier Intent Routing
    const matched = matchCatalogIntent(params.prompt);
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
            requestedReason: `${profile.name} asked Pepper: "${params.prompt.slice(0, 120)}"`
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
        matched.computeTier === 'tier0-local'
          ? 'running right in local RAM for free'
          : matched.guestOs === 'windows'
            ? 'waking up a turbo Windows GPU cloud console with Moonlight'
            : matched.computeTier === 'tier2-linux-gpu'
              ? 'powering up a Linux GPU cloud node on GPU.ai'
              : 'spinning up a speedy Linux Cloud VM over WebRTC';

      const fallbackReply = `Awesome idea, ${profile.name}! I'm transferring your ${matched.title} loading files into RAM and ${tierExplain}—let's play a quick warm-up trivia while your world loads!`;
      const llm = await generateLlmReplyIfAvailable({
        prompt: params.prompt,
        profile,
        matchedApp: matched,
        actionSummary: `Launching ${matched.title} (${matched.badgeLabel}) by ${tierExplain}.`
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

    // 4. General joyful conversation with helpful suggestions
    const actionSummary = `No specific app matched yet; chat warmly and suggest fun activities on PepperAi (Pixel Sketch, Astro Math Rocket, Scratch Lab, Minecraft Worlds).`;
    const llm = await generateLlmReplyIfAvailable({
      prompt: params.prompt,
      profile,
      actionSummary
    });

    this.store.addActivity({
      kidId: profile.id,
      kidName: profile.name,
      kind: 'pepper-chat',
      summary: `Chatted with Pepper: "${params.prompt.slice(0, 80)}"`
    });

    return {
      reply:
        llm?.text ||
        `Hey ${profile.name}! I'm Pepper, your cloud console buddy! Tell me what you feel like doing—we can draw a comic hero in local RAM, code a robot in Scratch Lab, or fire up a Cloud GPU for Minecraft Worlds!`,
      mood: 'happy',
      safety: { allowed: true },
      llmSource: llm?.source || 'kid-safe-engine',
      suggestedFollowUps: [
        'Build a volcano in Minecraft!',
        'Let’s draw a spaceship',
        'Help me practice math with rockets',
        'Open Scratch & Python Lab'
      ]
    };
  }
}
