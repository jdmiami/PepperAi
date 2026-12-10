import type { AgeTier, CatalogItem, KidProfile, SafetyEvaluation } from './types.js';

const AGE_TIER_RANK: Record<AgeTier, number> = {
  explorer: 1,
  builder: 2,
  teen: 3,
  parent: 4
};

const BLOCKED_PROMPT_PATTERNS: Array<{ regex: RegExp; reply: string }> = [
  {
    regex: /\b(hack\s+into|steal\s+password|bypass\s+parent|disable\s+parent|crack\s+pin|malware|ransomware|exploit)\b/i,
    reply:
      "Whoa, nice try, clever explorer! I can't help bypass parent settings or break into anything, but I CAN teach you how computers stay safe or launch Scratch Lab to build your own puzzle game!"
  },
  {
    regex: /\b(gore|bloody\s+kill|explicit|porn|nsfw|gambling|casino|buy\s+crypto|suicide|self[\s-]?harm|make\s+a\s+bomb|weapons?\s+recipe)\b/i,
    reply:
      "That topic isn't safe for our PepperAi console. Let's pick something awesome instead—like building a volcano in Minecraft, drawing a comic hero, or exploring space in Astro Math Rocket!"
  },
  {
    regex: /\b(my\s+home\s+address|social\s+security|credit\s+card\s+number|phone\s+number\s+is)\b/i,
    reply:
      "Good reminder: never share personal details like addresses, phone numbers, or card numbers online! Keep those private with a parent."
  }
];

export function isAgeTierSufficient(profileTier: AgeTier, minTier: AgeTier): boolean {
  return AGE_TIER_RANK[profileTier] >= AGE_TIER_RANK[minTier];
}

export function evaluatePromptSafety(prompt: string): SafetyEvaluation {
  for (const rule of BLOCKED_PROMPT_PATTERNS) {
    if (rule.regex.test(prompt)) {
      return {
        allowed: false,
        flaggedCategory: 'unsafe-content',
        reason: 'Prompt matched kid-safety filter',
        kidFriendlyMessage: rule.reply
      };
    }
  }
  return { allowed: true };
}

export function evaluateLaunchPolicy(params: {
  profile: KidProfile;
  app: CatalogItem;
  monthlySpendUsd: number;
  monthlyBudgetCapUsd: number;
  currentHour?: number;
}): SafetyEvaluation {
  const { profile, app, monthlySpendUsd, monthlyBudgetCapUsd } = params;

  if (profile.ageTier === 'parent') {
    return { allowed: true };
  }

  if (profile.blockedAppIds.includes(app.id)) {
    return {
      allowed: false,
      flaggedCategory: 'parent-approval',
      reason: 'App is blocked by parent policy',
      kidFriendlyMessage: `A parent paused ${app.title} for now. Want to pick another adventure from your shelf?`
    };
  }

  if (profile.usedMinutesToday >= profile.dailyLimitMinutes) {
    return {
      allowed: false,
      flaggedCategory: 'playtime-limit',
      reason: 'Daily playtime limit reached',
      kidFriendlyMessage: `Awesome session today, ${profile.name}! You've used your ${profile.dailyLimitMinutes} minutes for today. Ask a parent if you'd like bonus time!`
    };
  }

  if (typeof params.currentHour === 'number' && params.currentHour >= profile.bedtimeHour) {
    return {
      allowed: false,
      flaggedCategory: 'bedtime',
      reason: 'Past bedtime lock hour',
      kidFriendlyMessage: `It's cozy bedtime hours on PepperAi (after ${profile.bedtimeHour}:00). See you tomorrow for more adventures!`
    };
  }

  const explicitlyApproved = profile.approvedAppIds.includes(app.id);

  if (!isAgeTierSufficient(profile.ageTier, app.minAgeTier) && !explicitlyApproved) {
    return {
      allowed: false,
      requiresParentApproval: true,
      flaggedCategory: 'age-tier',
      reason: `App requires ${app.minAgeTier} tier (profile is ${profile.ageTier})`,
      kidFriendlyMessage: `${app.title} is rated for older players (${app.minAgeTier}+). I can send a quick ask to your parent's dashboard if you'd like!`
    };
  }

  if (app.requiresParentApproval && !explicitlyApproved) {
    return {
      allowed: false,
      requiresParentApproval: true,
      flaggedCategory: 'parent-approval',
      reason: 'App requires explicit parent approval',
      kidFriendlyMessage: `${app.title} uses a cloud gaming PC and needs a quick thumbs-up from a parent first. I've sent them a 1-tap request!`
    };
  }

  if (app.estimatedCostPerHourUsd > 0 && monthlySpendUsd >= monthlyBudgetCapUsd) {
    return {
      allowed: false,
      flaggedCategory: 'budget-cap',
      reason: 'Monthly cloud VM budget cap reached',
      kidFriendlyMessage: `Our cloud turbo budget ($${monthlyBudgetCapUsd.toFixed(2)}/mo) is full for now—so let's play a free Instant Local game like Pixel Sketch, Astro Math Rocket, or Story Studio!`
    };
  }

  return { allowed: true };
}
