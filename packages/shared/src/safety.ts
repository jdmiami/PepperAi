import type {
  AgeTier,
  BrandingThemePreset,
  CatalogItem,
  ComputeTier,
  HouseholdBranding,
  InstallSourceType,
  KidProfile,
  PlaytimeSchedule,
  SafetyEvaluation
} from './types.js';
import { findStoreAppBySource } from './catalog.js';

export const BRANDING_THEME_PRESETS: BrandingThemePreset[] = [
  {
    id: 'citrus-coral',
    name: 'Citrus Coral',
    description: 'Warm sunset coral paired with bright ocean teal',
    accentColor: '#FF6B35',
    secondaryColor: '#0EA5A4'
  },
  {
    id: 'arcade-cobalt',
    name: 'Arcade Cobalt',
    description: 'Electric arcade blue with golden trophy highlights',
    accentColor: '#2563EB',
    secondaryColor: '#F59E0B'
  },
  {
    id: 'forest-explorer',
    name: 'Forest Explorer',
    description: 'Fresh emerald canopy green with bright sky blue',
    accentColor: '#16A34A',
    secondaryColor: '#0284C7'
  },
  {
    id: 'berry-pop',
    name: 'Berry Pop',
    description: 'Vibrant berry rose with playful studio violet',
    accentColor: '#E11D48',
    secondaryColor: '#7C3AED'
  },
  {
    id: 'sunset-gold',
    name: 'Sunset Gold',
    description: 'Glowing tangerine orange with crisp meadow green',
    accentColor: '#EA580C',
    secondaryColor: '#059669'
  }
];

export function createDefaultHouseholdBranding(): HouseholdBranding {
  return {
    consoleTitle: 'PepperAi',
    tagline: 'Kid-Safe Cloud Console',
    mascotName: 'Pepper',
    accentColor: '#FF6B35',
    secondaryColor: '#0EA5A4',
    welcomeMessage: 'Pick your explorer profile to start creating, learning, and playing!'
  };
}

export function createDefaultPlaytimeSchedule(ageTier: AgeTier = 'explorer'): PlaytimeSchedule {
  return {
    enabled: false,
    startHour: 7,
    endHour: ageTier === 'explorer' ? 20 : ageTier === 'builder' ? 21 : 22,
    weekendBonusMinutes: 30
  };
}

export function isHourWithinPlaytimeSchedule(schedule: PlaytimeSchedule, hour: number): boolean {
  if (!schedule.enabled) {
    return true;
  }
  const start = Math.max(0, Math.min(24, Math.floor(schedule.startHour)));
  const end = Math.max(0, Math.min(24, Math.floor(schedule.endHour)));
  const normalizedHour = ((Math.floor(hour) % 24) + 24) % 24;

  if (start < end) {
    return normalizedHour >= start && normalizedHour < end;
  }
  if (start > end) {
    return normalizedHour >= start || normalizedHour < end;
  }
  return false;
}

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

const DANGEROUS_SCHEME_PATTERN = /^(?:javascript|vbscript|data|file|chrome|about|blob|ftp|pepper):/i;
const EMBEDDED_DANGEROUS_SCHEME_PATTERN = /(?:javascript:|vbscript:|file:\/\/|data:text\/html)/i;
const SHELL_INJECTION_PATTERN = /[;`|<>\\'"$\x00-\x1f\x7f]|&&|\|\|/;
const GITHUB_SLUG_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const FLATPAK_ID_PATTERN = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){1,6}$/;
const APT_PACKAGE_PATTERN = /^[a-z0-9][a-z0-9+.-]{0,127}$/;
const WINGET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/;
const STEAM_APP_ID_PATTERN = /^\d{1,10}$/;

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
  nowHour?: number;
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

  const explicitHour =
    typeof params.nowHour === 'number'
      ? params.nowHour
      : typeof params.currentHour === 'number'
        ? params.currentHour
        : undefined;
  const effectiveHour = explicitHour ?? new Date().getHours();

  if (profile.schedule?.enabled) {
    if (!isHourWithinPlaytimeSchedule(profile.schedule, effectiveHour)) {
      return {
        allowed: false,
        flaggedCategory: 'bedtime',
        reason: 'Quiet hours / bedtime schedule active',
        kidFriendlyMessage: `Quiet hours are active on PepperAi right now! Playtime opens between ${profile.schedule.startHour}:00 and ${profile.schedule.endHour}:00. See you then!`
      };
    }
  } else if (typeof explicitHour === 'number' && explicitHour >= profile.bedtimeHour) {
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

  if (
    Array.isArray(profile.allowedTiers) &&
    profile.allowedTiers.length > 0 &&
    !profile.allowedTiers.includes(app.computeTier) &&
    !explicitlyApproved
  ) {
    return {
      allowed: false,
      requiresParentApproval: true,
      flaggedCategory: 'parent-approval',
      reason: `Compute tier ${app.computeTier} is not enabled for ${profile.name}`,
      kidFriendlyMessage: `${app.title} runs on ${app.computeTier} compute and needs a quick parent thumbs-up first!`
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

export interface InstallPolicyParams {
  profile: KidProfile;
  sourceType: InstallSourceType;
  sourceRef: string;
  computeTier: ComputeTier;
  isParentInitiated?: boolean;
  curatedApp?: CatalogItem;
}

function unsafeSource(reason: string): SafetyEvaluation {
  return {
    allowed: false,
    flaggedCategory: 'unsafe-source',
    reason,
    kidFriendlyMessage:
      "Whoa—that app link or package name doesn't look safe for PepperAi OS, so I blocked it right away! Try a verified Store app or ask a parent to double-check the address."
  };
}

function validateInstallSourceRef(
  sourceType: InstallSourceType,
  sourceRef: string
): SafetyEvaluation | null {
  const raw = sourceRef.trim();
  if (!raw || raw.length > 512) {
    return unsafeSource('Install source reference is empty or too long');
  }

  if (DANGEROUS_SCHEME_PATTERN.test(raw) || EMBEDDED_DANGEROUS_SCHEME_PATTERN.test(raw)) {
    return unsafeSource('Blocked dangerous URL scheme in install source');
  }

  if (SHELL_INJECTION_PATTERN.test(raw) || raw.includes('..')) {
    return unsafeSource('Blocked shell metacharacters or path traversal in install source');
  }

  if (sourceType === 'web-app') {
    if (/\s/.test(raw)) {
      return unsafeSource('Web app URL cannot contain whitespace');
    }
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return unsafeSource('Invalid web app URL');
    }
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol !== 'https:' && !isLocalHttp) {
      return unsafeSource(`Disallowed web app protocol: ${parsed.protocol}`);
    }
    if (parsed.username || parsed.password) {
      return unsafeSource('Embedded credentials in web app URL are not allowed');
    }
    return null;
  }

  if (sourceType === 'github-repo') {
    if (/\s/.test(raw)) {
      return unsafeSource('GitHub repository reference cannot contain whitespace');
    }
    if (GITHUB_SLUG_PATTERN.test(raw)) {
      const [owner, repo] = raw.split('/');
      if (!owner || !repo || owner === '.' || repo === '.') {
        return unsafeSource('Invalid GitHub owner/repo slug');
      }
      return null;
    }
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return unsafeSource('Invalid GitHub repository URL or owner/repo format');
    }
    if (parsed.protocol !== 'https:') {
      return unsafeSource('GitHub repository URL must use https://');
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      return unsafeSource('GitHub repo source must point to github.com');
    }
    if (parsed.username || parsed.password) {
      return unsafeSource('Embedded credentials in GitHub URL are not allowed');
    }
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2) {
      return unsafeSource('GitHub URL must include owner and repository name');
    }
    const slug = `${segments[0]}/${segments[1].replace(/\.git$/i, '')}`;
    if (!GITHUB_SLUG_PATTERN.test(slug)) {
      return unsafeSource('GitHub URL contains invalid owner or repository characters');
    }
    return null;
  }

  if (sourceType === 'steam') {
    if (raw === 'steam-client' || STEAM_APP_ID_PATTERN.test(raw)) {
      return null;
    }
    if (/^https:\/\/store\.steampowered\.com\/app\/\d{1,10}(?:\/[A-Za-z0-9._-]*)?\/?$/.test(raw)) {
      return null;
    }
    return unsafeSource('Steam source must be a numeric Steam AppID, steam-client, or valid Steam store app URL');
  }

  if (sourceType === 'flatpak' || sourceType === 'prism-minecraft') {
    if (!FLATPAK_ID_PATTERN.test(raw)) {
      return unsafeSource('Invalid Flatpak reverse-DNS application ID');
    }
    return null;
  }

  if (sourceType === 'apt') {
    if (!APT_PACKAGE_PATTERN.test(raw)) {
      return unsafeSource('Invalid APT package name');
    }
    return null;
  }

  if (sourceType === 'winget') {
    if (!WINGET_ID_PATTERN.test(raw) || raw.startsWith('.') || raw.endsWith('.')) {
      return unsafeSource('Invalid Winget package identifier');
    }
    return null;
  }

  return unsafeSource('Unsupported install source type');
}

export function evaluateInstallPolicy(params: InstallPolicyParams): SafetyEvaluation {
  const { profile, sourceType, sourceRef, computeTier, isParentInitiated } = params;

  // 1. Always enforce hard security validation (blocks dangerous schemes & shell injection for everyone)
  const sourceValidationError = validateInstallSourceRef(sourceType, sourceRef);
  if (sourceValidationError) {
    return sourceValidationError;
  }

  // 2. Parents can install any validated safe source directly
  if (isParentInitiated || profile.ageTier === 'parent') {
    return { allowed: true };
  }

  const curated = params.curatedApp ?? findStoreAppBySource(sourceType, sourceRef);

  if (curated && profile.blockedAppIds.includes(curated.id)) {
    return {
      allowed: false,
      flaggedCategory: 'parent-approval',
      reason: 'App is blocked by parent policy',
      kidFriendlyMessage: `A parent paused ${curated.title} for now. Want to explore another app in the Store?`
    };
  }

  if (curated && profile.approvedAppIds.includes(curated.id)) {
    return { allowed: true };
  }

  // 3. Explorer tier: only curated free web apps within age tier are auto-allowed
  if (profile.ageTier === 'explorer') {
    const isCuratedFreeWebApp =
      Boolean(curated) &&
      sourceType === 'web-app' &&
      computeTier === 'tier0-local' &&
      (curated?.estimatedCostPerHourUsd ?? 0) === 0;

    if (isCuratedFreeWebApp && curated) {
      if (!isAgeTierSufficient(profile.ageTier, curated.minAgeTier)) {
        return {
          allowed: false,
          requiresParentApproval: true,
          flaggedCategory: 'age-tier',
          reason: `App requires ${curated.minAgeTier} tier (profile is ${profile.ageTier})`,
          kidFriendlyMessage: `${curated.title} is rated for ${curated.minAgeTier}+ players. I can ask a parent to unlock it for you!`
        };
      }
      if (!curated.requiresParentApproval) {
        return { allowed: true };
      }
    }

    return {
      allowed: false,
      requiresParentApproval: true,
      flaggedCategory: 'parent-approval',
      reason: `Explorer tier requires parent approval to install ${sourceType} (${sourceRef})`,
      kidFriendlyMessage:
        "Installing new apps or cloud games needs a quick thumbs-up from a parent first! I've queued a 1-tap approval request on the Parent Dashboard."
    };
  }

  // 4. Builder / Teen tiers: curated safe Linux CPU & free web apps allowed within tier rules;
  //    unverified GitHub repos, custom URLs, Steam/Windows, or paid GPU tiers queue parent approval.
  if (!curated) {
    return {
      allowed: false,
      requiresParentApproval: true,
      flaggedCategory: 'parent-approval',
      reason: `Unverified custom ${sourceType} install requires parent approval`,
      kidFriendlyMessage:
        "Custom repos and unverified installs need a quick parent check before we add them to the console. I've sent an approval request!"
    };
  }

  if (
    computeTier === 'tier2-linux-gpu' ||
    computeTier === 'tier2-windows-gpu' ||
    sourceType === 'steam' ||
    sourceType === 'winget'
  ) {
    return {
      allowed: false,
      requiresParentApproval: true,
      flaggedCategory: 'parent-approval',
      reason: `Paid GPU or ${sourceType} install (${curated.title}) requires parent approval`,
      kidFriendlyMessage: `${curated.title} uses a cloud GPU or Windows/Steam installer, so a parent needs to give a quick 1-tap okay first!`
    };
  }

  if (!isAgeTierSufficient(profile.ageTier, curated.minAgeTier)) {
    return {
      allowed: false,
      requiresParentApproval: true,
      flaggedCategory: 'age-tier',
      reason: `App requires ${curated.minAgeTier} tier (profile is ${profile.ageTier})`,
      kidFriendlyMessage: `${curated.title} is rated for ${curated.minAgeTier}+ players. I can send a quick ask to your parent's dashboard!`
    };
  }

  if (curated.requiresParentApproval) {
    return {
      allowed: false,
      requiresParentApproval: true,
      flaggedCategory: 'parent-approval',
      reason: `${curated.title} requires explicit parent approval`,
      kidFriendlyMessage: `${curated.title} needs a quick thumbs-up from a parent before installing!`
    };
  }

  return { allowed: true };
}
