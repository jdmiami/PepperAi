import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AI_PROVIDER_META,
  CLOUD_PROVIDER_IDS,
  CLOUD_PROVIDER_META_MAP,
  DEFAULT_MINI_BROWSER_BOOKMARKS,
  PEPPER_CATALOG,
  createDefaultAiProvidersState,
  createDefaultCloudProviderStatus,
  createDefaultCloudProvidersState,
  createDefaultHouseholdBranding,
  createDefaultPlaytimeSchedule,
  maskApiKey,
  type ActiveSession,
  type ActivityLogEntry,
  type AiProviderId,
  type AiProviderKeyStatus,
  type AiProvidersState,
  type CatalogCategory,
  type CatalogItem,
  type CloudProviderId,
  type CloudProviderStatus,
  type CloudProviderTestResult,
  type CloudProviderUpdateRequest,
  type CloudProvidersState,
  type ComputeTier,
  type HouseholdBranding,
  type HouseholdState,
  type InstallCatalogRequest,
  type KidProfile,
  type KidProfileUpdateRequest,
  type MiniBrowserBookmark,
  type PairedDevice,
  type PendingApproval,
  type PinSymbol,
  type PlaytimeSchedule
} from '@pepperai/shared';
import { SecretsStore } from './secrets.js';

const VALID_AI_PROVIDERS: AiProviderId[] = [
  'gpuai',
  'chatgpt-account',
  'openai',
  'gemini',
  'anthropic',
  'custom',
  'kid-safe-engine'
];

const VALID_PIN_SYMBOLS: readonly PinSymbol[] = ['triangle', 'circle', 'square', 'star'];
const VALID_COMPUTE_TIERS: readonly ComputeTier[] = [
  'tier0-local',
  'tier1-linux-cpu',
  'tier2-linux-gpu',
  'tier2-windows-gpu'
];
const VALID_CATALOG_CATEGORIES: readonly CatalogCategory[] = ['play', 'create', 'learn', 'explore'];

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === 'string' && VALID_AI_PROVIDERS.includes(value as AiProviderId);
}

export interface UpdateAiProviderInput {
  apiKey?: string;
  clearApiKey?: boolean;
  model?: string;
  baseUrl?: string;
  accountConnected?: boolean;
  accountEmail?: string;
  setActive?: boolean;
}

export interface BrandingUpdateInput extends Partial<HouseholdBranding> {
  householdName?: string;
}

export interface DeleteProfileResult {
  deleted: boolean;
  status?: number;
  error?: string;
}

function sanitizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  const sixDigit = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (sixDigit) {
    return `#${sixDigit[1].toUpperCase()}`;
  }
  const threeDigit = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (threeDigit) {
    const [r, g, b] = threeDigit[1].toUpperCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

function sanitizeText(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, '').trim();
  return cleaned.slice(0, maxLen);
}

function sanitizePinSymbols(value: unknown): PinSymbol[] | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const valid = value.every(
    (item): item is PinSymbol =>
      typeof item === 'string' && (VALID_PIN_SYMBOLS as readonly string[]).includes(item)
  );
  return valid ? [...value] : null;
}

function sanitizeSchedule(
  input: Partial<PlaytimeSchedule> | undefined,
  fallback: PlaytimeSchedule
): PlaytimeSchedule {
  if (!input || typeof input !== 'object') return { ...fallback };
  const startRaw = typeof input.startHour === 'number' && Number.isFinite(input.startHour)
    ? Math.floor(input.startHour)
    : fallback.startHour;
  const endRaw = typeof input.endHour === 'number' && Number.isFinite(input.endHour)
    ? Math.floor(input.endHour)
    : fallback.endHour;
  const bonusRaw =
    typeof input.weekendBonusMinutes === 'number' && Number.isFinite(input.weekendBonusMinutes)
      ? Math.floor(input.weekendBonusMinutes)
      : fallback.weekendBonusMinutes;
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : fallback.enabled,
    startHour: Math.max(0, Math.min(23, startRaw)),
    endHour: Math.max(1, Math.min(24, endRaw)),
    weekendBonusMinutes: Math.max(0, Math.min(240, bonusRaw))
  };
}

function sanitizeBranding(
  raw: Partial<HouseholdBranding> | undefined,
  base: HouseholdBranding
): HouseholdBranding {
  if (!raw || typeof raw !== 'object') {
    return { ...base };
  }
  const consoleTitle = sanitizeText(raw.consoleTitle, 48);
  const tagline = sanitizeText(raw.tagline, 80);
  const mascotName = sanitizeText(raw.mascotName, 32);
  const welcomeMessage = sanitizeText(raw.welcomeMessage, 200);

  return {
    consoleTitle: consoleTitle || base.consoleTitle,
    tagline: tagline || base.tagline,
    mascotName: mascotName || base.mascotName,
    accentColor: sanitizeHexColor(raw.accentColor, base.accentColor),
    secondaryColor: sanitizeHexColor(raw.secondaryColor, base.secondaryColor),
    welcomeMessage: welcomeMessage || base.welcomeMessage
  };
}

function buildInitialCloudProvidersState(): CloudProvidersState {
  const state = createDefaultCloudProvidersState();
  const liveAll = process.env.PEPPER_LIVE_CLOUD_PROVISION === 'true';
  const gpuAiLive = process.env.PEPPER_GPUAI_SANDBOX === 'false' || liveAll;

  if (process.env.GPUAI_API_BASE?.trim()) {
    state.providers.gpuai.endpoint = process.env.GPUAI_API_BASE.trim();
  }
  state.providers.gpuai.liveMode = gpuAiLive;

  if (process.env.FLY_APP_NAME?.trim()) {
    state.providers.fly.appName = process.env.FLY_APP_NAME.trim();
  }
  if (process.env.FLY_REGION?.trim()) {
    state.providers.fly.region = process.env.FLY_REGION.trim();
  }
  state.providers.fly.liveMode = liveAll;

  const homelabSunshine = process.env.PEPPER_HOMELAB_SUNSHINE_HOST?.trim() || '';
  const homelabWebRtc = process.env.PEPPER_HOMELAB_WEBRTC_URL?.trim() || '';
  state.providers.homelab.enabled = process.env.PEPPER_HOMELAB_ENABLED !== 'false';
  state.providers.homelab.endpoint = homelabSunshine;
  state.providers.homelab.webrtcUrl = homelabWebRtc;
  state.providers.homelab.liveMode = Boolean(homelabSunshine || homelabWebRtc);

  if (process.env.AWS_REGION?.trim()) {
    state.providers['windows-gpu'].region = process.env.AWS_REGION.trim();
  }
  state.providers['windows-gpu'].liveMode = liveAll;

  return state;
}

function resolveDefaultActiveProvider(secrets: SecretsStore): AiProviderId {
  const fromEnv = process.env.PEPPER_LLM_PROVIDER?.trim().toLowerCase();
  if (isAiProviderId(fromEnv)) {
    return fromEnv;
  }
  if (secrets.getProviderKey('gpuai')) return 'gpuai';
  if (secrets.getProviderKey('gemini')) return 'gemini';
  if (secrets.getProviderKey('openai')) return 'openai';
  if (secrets.getProviderKey('anthropic')) return 'anthropic';
  return 'kid-safe-engine';
}

function createDefaultHousehold(secrets: SecretsStore): HouseholdState {
  const now = new Date().toISOString();
  const activeProvider = resolveDefaultActiveProvider(secrets);
  return {
    id: 'house-rivera',
    name: 'Rivera Family Console',
    pairingCode: 'PEP-482',
    monthlyBudgetCapUsd: 25.0,
    monthlySpendUsd: 3.42,
    llmProvider: activeProvider,
    branding: createDefaultHouseholdBranding(),
    cloudProviders: buildInitialCloudProvidersState(),
    profiles: [
      {
        id: 'kid-maya',
        name: 'Maya',
        age: 7,
        ageTier: 'explorer',
        avatarEmoji: '🦊',
        avatarColor: '#F04E23',
        pin: ['triangle', 'triangle', 'circle', 'circle'],
        dailyLimitMinutes: 90,
        usedMinutesToday: 24,
        bedtimeHour: 21,
        approvedAppIds: ['pixel-sketch', 'math-rocket', 'story-studio', 'scratch-lab', 'minecraft-shaders'],
        blockedAppIds: [],
        favoriteTheme: 'sunny-arcade',
        schedule: createDefaultPlaytimeSchedule('explorer'),
        pinnedAppIds: ['pixel-sketch', 'minecraft-shaders']
      },
      {
        id: 'kid-leo',
        name: 'Leo',
        age: 11,
        ageTier: 'builder',
        avatarEmoji: '🦖',
        avatarColor: '#0EA5A4',
        pin: ['circle', 'square', 'star', 'triangle'],
        dailyLimitMinutes: 120,
        usedMinutesToday: 38,
        bedtimeHour: 22,
        approvedAppIds: [
          'pixel-sketch',
          'math-rocket',
          'story-studio',
          'scratch-lab',
          'safe-explorer',
          'minecraft-shaders',
          'blender-3d-maker'
        ],
        blockedAppIds: [],
        favoriteTheme: 'ocean-forge',
        schedule: createDefaultPlaytimeSchedule('builder'),
        pinnedAppIds: ['minecraft-shaders', 'blender-3d-maker']
      },
      {
        id: 'parent-alex',
        name: 'Alex (Parent)',
        age: 38,
        ageTier: 'parent',
        avatarEmoji: '🛡️',
        avatarColor: '#1E293B',
        pin: ['triangle', 'circle', 'square', 'star'],
        dailyLimitMinutes: 999,
        usedMinutesToday: 0,
        bedtimeHour: 24,
        approvedAppIds: [],
        blockedAppIds: [],
        favoriteTheme: 'studio-slate'
      }
    ],
    devices: [
      {
        id: 'dev-living-room',
        name: 'Living Room Mini-PC',
        bootMode: 'pepper-seed-wifi',
        hardwareSummary: 'x86_64 • 4GB RAM • Intel Wi-Fi 6 • DualSense Controller',
        online: true,
        lastSeenAt: now,
        pairedAt: now,
        deviceToken: 'pepper_dev_living_room_01'
      },
      {
        id: 'dev-lenovo-80tj',
        name: 'Lenovo IdeaPad 110 (80TJ)',
        bootMode: 'pepper-seed-wifi',
        hardwareSummary: 'AMD A6-7310 • 4GB DDR3L (zram) • Radeon R4 UVD 4.2 H.264 VA-API • QCA9377/RTL8821AE Wi-Fi',
        online: true,
        lastSeenAt: now,
        pairedAt: now,
        deviceToken: 'pepper_dev_lenovo_80tj_02'
      }
    ],
    pendingApprovals: [
      {
        id: 'apr-demo-1',
        kidId: 'kid-leo',
        kidName: 'Leo',
        appId: 'roblox-windows-gpu',
        appTitle: 'Roblox Studio & Worlds',
        computeTier: 'tier2-windows-gpu',
        requestedReason: 'Leo asked Pepper to build a space obby in Roblox Studio on a Windows GPU VM.',
        createdAt: now,
        status: 'pending',
        kind: 'launch'
      }
    ],
    activeSessions: [],
    activityLog: [
      {
        id: 'log-boot-1',
        timestamp: now,
        kidId: 'system',
        kidName: 'Pepper Seed',
        kind: 'vm-lifecycle',
        summary: 'Living Room Mini-PC netbooted Stage 1 Pepper AI Harness into RAM (online in 6.4s).'
      }
    ],
    installedApps: [],
    aiProviders: createDefaultAiProvidersState(activeProvider),
    miniBrowserBookmarks: DEFAULT_MINI_BROWSER_BOOKMARKS.map((bm) => ({ ...bm })),
    vaultConfigured: secrets.isVaultConfigured()
  };
}

export class HouseholdStore {
  private state: HouseholdState;
  private persistPath?: string;
  public readonly secrets: SecretsStore;
  public liveCloudProvisioning = process.env.PEPPER_LIVE_CLOUD_PROVISION === 'true';

  constructor(persistPath?: string, secretsStore?: SecretsStore) {
    this.persistPath = persistPath;
    const derivedSecretsPath = persistPath
      ? path.join(path.dirname(persistPath), 'secrets.json')
      : undefined;
    this.secrets = secretsStore ?? new SecretsStore(derivedSecretsPath);

    let loadedFromDisk = false;
    if (persistPath && fs.existsSync(persistPath)) {
      try {
        const raw = fs.readFileSync(persistPath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<HouseholdState>;
        this.state = this.migrateState(parsed);
        loadedFromDisk = true;
      } catch {
        this.state = createDefaultHousehold(this.secrets);
      }
    } else {
      this.state = createDefaultHousehold(this.secrets);
    }

    this.syncSecretsIntoState();
    if (!loadedFromDisk || persistPath) {
      this.save();
    }
  }

  private migrateState(raw: Partial<HouseholdState>): HouseholdState {
    const defaults = createDefaultHousehold(this.secrets);
    const activeProviderCandidate = isAiProviderId(raw.aiProviders?.activeProvider)
      ? raw.aiProviders.activeProvider
      : isAiProviderId(raw.llmProvider)
        ? raw.llmProvider
        : defaults.aiProviders.activeProvider;

    const mergedAi = createDefaultAiProvidersState(activeProviderCandidate);
    if (raw.aiProviders?.providers) {
      for (const providerId of VALID_AI_PROVIDERS) {
        const existing = raw.aiProviders.providers[providerId];
        if (existing) {
          mergedAi.providers[providerId] = {
            configured: Boolean(existing.configured),
            maskedKey: existing.maskedKey,
            model: existing.model || mergedAi.providers[providerId].model,
            baseUrl: existing.baseUrl ?? mergedAi.providers[providerId].baseUrl,
            accountConnected: existing.accountConnected,
            accountEmail: existing.accountEmail,
            lastTestedAt: existing.lastTestedAt,
            lastTestOk: existing.lastTestOk,
            lastTestMessage: existing.lastTestMessage
          };
        }
      }
    }

    const mergedBranding = sanitizeBranding(raw.branding, defaults.branding);

    const mergedCloud = buildInitialCloudProvidersState();
    if (raw.cloudProviders && typeof raw.cloudProviders === 'object') {
      if (typeof raw.cloudProviders.preferHomelabFirst === 'boolean') {
        mergedCloud.preferHomelabFirst = raw.cloudProviders.preferHomelabFirst;
      }
      if (
        typeof raw.cloudProviders.autoTerminateMinutes === 'number' &&
        Number.isFinite(raw.cloudProviders.autoTerminateMinutes)
      ) {
        mergedCloud.autoTerminateMinutes = Math.max(
          5,
          Math.min(240, Math.round(raw.cloudProviders.autoTerminateMinutes))
        );
      }
      if (raw.cloudProviders.providers) {
        for (const providerId of CLOUD_PROVIDER_IDS) {
          const existing = raw.cloudProviders.providers[providerId];
          const base = mergedCloud.providers[providerId];
          if (existing) {
            mergedCloud.providers[providerId] = {
              ...base,
              enabled: typeof existing.enabled === 'boolean' ? existing.enabled : base.enabled,
              liveMode: typeof existing.liveMode === 'boolean' ? existing.liveMode : base.liveMode,
              configured: Boolean(existing.configured),
              maskedCredential: existing.maskedCredential,
              endpoint: typeof existing.endpoint === 'string' ? existing.endpoint : base.endpoint,
              webrtcUrl: typeof existing.webrtcUrl === 'string' ? existing.webrtcUrl : base.webrtcUrl,
              appName: typeof existing.appName === 'string' ? existing.appName : base.appName,
              region: typeof existing.region === 'string' ? existing.region : base.region,
              gpuType: typeof existing.gpuType === 'string' ? existing.gpuType : base.gpuType,
              maxPricePerHourUsd:
                typeof existing.maxPricePerHourUsd === 'number' &&
                Number.isFinite(existing.maxPricePerHourUsd)
                  ? Math.max(0, existing.maxPricePerHourUsd)
                  : base.maxPricePerHourUsd,
              lastTestedAt: existing.lastTestedAt,
              lastTestOk: existing.lastTestOk,
              lastTestMessage: existing.lastTestMessage,
              latencyMs: existing.latencyMs
            };
          }
        }
      }
    }

    const bookmarks =
      Array.isArray(raw.miniBrowserBookmarks) && raw.miniBrowserBookmarks.length > 0
        ? raw.miniBrowserBookmarks
        : DEFAULT_MINI_BROWSER_BOOKMARKS.map((bm) => ({ ...bm }));

    return {
      ...defaults,
      ...raw,
      branding: mergedBranding,
      cloudProviders: mergedCloud,
      installedApps: Array.isArray(raw.installedApps) ? raw.installedApps : [],
      aiProviders: mergedAi,
      miniBrowserBookmarks: bookmarks,
      vaultConfigured: this.secrets.isVaultConfigured(),
      llmProvider: mergedAi.activeProvider
    };
  }

  public syncSecretsIntoState(): void {
    const ai = this.state.aiProviders;
    for (const providerId of VALID_AI_PROVIDERS) {
      const status = ai.providers[providerId] ?? {
        configured: false,
        model: AI_PROVIDER_META[providerId].defaultModel,
        baseUrl: AI_PROVIDER_META[providerId].defaultBaseUrl
      };
      ai.providers[providerId] = status;

      const rawKey = this.secrets.getProviderKey(providerId);
      const masked = rawKey ? maskApiKey(rawKey) : undefined;

      if (providerId === 'kid-safe-engine') {
        status.configured = true;
        delete status.maskedKey;
      } else if (providerId === 'chatgpt-account') {
        if (masked) {
          status.maskedKey = masked;
        } else {
          delete status.maskedKey;
        }
        status.configured = Boolean(
          status.accountConnected || rawKey || (status.baseUrl && status.baseUrl.trim())
        );
      } else if (providerId === 'custom') {
        if (masked) {
          status.maskedKey = masked;
        } else {
          delete status.maskedKey;
        }
        if (rawKey) {
          status.configured = true;
        } else {
          status.configured = Boolean(status.configured && status.baseUrl?.trim());
        }
      } else {
        if (masked) {
          status.maskedKey = masked;
          status.configured = true;
        } else {
          delete status.maskedKey;
          status.configured = false;
        }
      }
    }

    if (!this.state.cloudProviders || !this.state.cloudProviders.providers) {
      this.state.cloudProviders = buildInitialCloudProvidersState();
    }
    for (const providerId of CLOUD_PROVIDER_IDS) {
      const status =
        this.state.cloudProviders.providers[providerId] ??
        createDefaultCloudProviderStatus(providerId);
      this.state.cloudProviders.providers[providerId] = status;

      const rawCred = this.secrets.getCloudCredential(providerId);
      const masked = rawCred ? maskApiKey(rawCred) : undefined;

      if (masked) {
        status.maskedCredential = masked;
      } else {
        delete status.maskedCredential;
      }

      if (providerId === 'homelab') {
        status.configured = Boolean(status.endpoint?.trim() || status.webrtcUrl?.trim());
      } else {
        status.configured = Boolean(rawCred);
      }
    }

    this.state.llmProvider = ai.activeProvider;
    this.state.vaultConfigured = this.secrets.isVaultConfigured();
  }

  private save(): void {
    if (!this.persistPath) return;
    try {
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      fs.writeFileSync(this.persistPath, JSON.stringify(this.state, null, 2));
    } catch {
      // Non-fatal in ephemeral containers
    }
  }

  getState(): HouseholdState {
    this.syncSecretsIntoState();
    return this.state;
  }

  getAllCatalogItems(): CatalogItem[] {
    return [...PEPPER_CATALOG, ...this.state.installedApps];
  }

  getProfile(kidId: string): KidProfile | undefined {
    return this.state.profiles.find((p) => p.id === kidId);
  }

  getParentProfile(): KidProfile {
    return this.state.profiles.find((p) => p.ageTier === 'parent') ?? this.state.profiles[0];
  }

  refreshVaultConfigured(): void {
    this.state.vaultConfigured = this.secrets.isVaultConfigured();
    this.save();
  }

  // =========================================================================
  // Installed Apps Catalog
  // =========================================================================
  addInstalledApp(app: CatalogItem): CatalogItem {
    const normalized: CatalogItem = {
      ...app,
      isCustomInstalled: true
    };
    const idx = this.state.installedApps.findIndex((item) => item.id === normalized.id);
    if (idx >= 0) {
      this.state.installedApps[idx] = normalized;
    } else {
      this.state.installedApps.unshift(normalized);
    }
    this.save();
    return normalized;
  }

  removeInstalledApp(appId: string): boolean {
    const idx = this.state.installedApps.findIndex((item) => item.id === appId);
    if (idx < 0) return false;
    const [removed] = this.state.installedApps.splice(idx, 1);
    this.addActivity({
      kidId: 'parent-alex',
      kidName: 'Parent',
      kind: 'app-install',
      summary: `Uninstalled ${removed.title} from PepperAi console.`,
      computeTier: removed.computeTier
    });
    this.save();
    return true;
  }

  // =========================================================================
  // Multi-AI Providers Configuration
  // =========================================================================
  getAiProvidersState(): AiProvidersState {
    this.syncSecretsIntoState();
    return this.state.aiProviders;
  }

  updateAiProvider(providerId: AiProviderId, update: UpdateAiProviderInput): AiProvidersState {
    const status = this.state.aiProviders.providers[providerId];
    if (update.clearApiKey === true) {
      this.secrets.clearProviderKey(providerId);
      if (providerId === 'custom' && !update.baseUrl) {
        status.configured = false;
      }
    } else if (typeof update.apiKey === 'string' && update.apiKey.trim()) {
      this.secrets.setProviderKey(providerId, update.apiKey.trim());
    }

    if (typeof update.model === 'string' && update.model.trim()) {
      status.model = update.model.trim();
    }

    if (typeof update.baseUrl === 'string') {
      const cleanUrl = update.baseUrl.trim();
      status.baseUrl = cleanUrl || undefined;
      if (providerId === 'custom') {
        status.configured = Boolean(cleanUrl);
      }
    }

    if (typeof update.accountConnected === 'boolean') {
      status.accountConnected = update.accountConnected;
    }

    if (typeof update.accountEmail === 'string') {
      status.accountEmail = update.accountEmail.trim() || undefined;
    }

    if (update.setActive === true) {
      this.state.aiProviders.activeProvider = providerId;
    }

    this.syncSecretsIntoState();
    this.addActivity({
      kidId: 'parent-alex',
      kidName: 'Parent',
      kind: 'ai-config',
      summary: `Updated AI brain settings for ${AI_PROVIDER_META[providerId].name}${update.setActive ? ' (set active)' : ''}.`
    });
    this.save();
    return this.state.aiProviders;
  }

  setActiveAiProvider(providerId: AiProviderId): AiProvidersState {
    this.state.aiProviders.activeProvider = providerId;
    this.syncSecretsIntoState();
    this.addActivity({
      kidId: 'parent-alex',
      kidName: 'Parent',
      kind: 'ai-config',
      summary: `Switched active Pepper AI brain to ${AI_PROVIDER_META[providerId].name}.`
    });
    this.save();
    return this.state.aiProviders;
  }

  recordAiProviderTest(providerId: AiProviderId, ok: boolean, message: string): AiProviderKeyStatus {
    const status = this.state.aiProviders.providers[providerId];
    status.lastTestedAt = new Date().toISOString();
    status.lastTestOk = ok;
    status.lastTestMessage = message;
    this.syncSecretsIntoState();
    this.save();
    return status;
  }

  // =========================================================================
  // Mini Browser Bookmarks
  // =========================================================================
  getMiniBrowserBookmarks(): MiniBrowserBookmark[] {
    return this.state.miniBrowserBookmarks;
  }

  addMiniBrowserBookmark(input: {
    title: string;
    url: string;
    category?: MiniBrowserBookmark['category'];
    description?: string;
    requiresExternalAuthWindow?: boolean;
    providerHint?: AiProviderId;
  }): MiniBrowserBookmark {
    const cleanTitle = input.title.trim();
    const cleanUrl = input.url.trim();
    if (!cleanTitle) {
      throw new Error('Bookmark title is required');
    }
    if (!cleanUrl) {
      throw new Error('Bookmark URL is required');
    }

    if (cleanUrl !== 'pepper://vault') {
      let parsed: URL;
      try {
        parsed = new URL(cleanUrl);
      } catch {
        throw new Error('Bookmark URL must be a valid https:// or http:// URL');
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error(`Unsupported bookmark URL protocol: ${parsed.protocol}`);
      }
      if (parsed.username || parsed.password) {
        throw new Error('Embedded credentials in bookmark URLs are not allowed');
      }
    }

    const validCategories: Array<MiniBrowserBookmark['category']> = [
      'ai-login',
      'api-keys',
      'vault',
      'games',
      'custom'
    ];
    const category =
      input.category && validCategories.includes(input.category) ? input.category : 'custom';

    const bookmark: MiniBrowserBookmark = {
      id: `bm-${crypto.randomBytes(4).toString('hex')}`,
      title: cleanTitle,
      url: cleanUrl,
      category,
      description: input.description?.trim() || 'Saved parent portal bookmark',
      requiresExternalAuthWindow: Boolean(input.requiresExternalAuthWindow),
      providerHint: isAiProviderId(input.providerHint) ? input.providerHint : undefined,
      isCustom: true
    };

    this.state.miniBrowserBookmarks.push(bookmark);
    this.save();
    return bookmark;
  }

  deleteMiniBrowserBookmark(id: string): boolean {
    const idx = this.state.miniBrowserBookmarks.findIndex((b) => b.id === id);
    if (idx < 0) return false;
    this.state.miniBrowserBookmarks.splice(idx, 1);
    this.save();
    return true;
  }

  // =========================================================================
  // Devices, Activity, Approvals, Profiles & Sessions
  // =========================================================================
  touchDevice(deviceId: string, hardwareSummary?: string, bootMode?: PairedDevice['bootMode']): PairedDevice {
    const now = new Date().toISOString();
    let device = this.state.devices.find((d) => d.id === deviceId);
    if (!device) {
      device = {
        id: deviceId,
        name: `Pepper Console (${deviceId.slice(-4)})`,
        bootMode: bootMode ?? 'pepper-seed-wifi',
        hardwareSummary: hardwareSummary ?? 'x86_64 Thin Client (Stage 1 RAM)',
        online: true,
        lastSeenAt: now,
        pairedAt: now,
        deviceToken: `pepper_dev_${crypto.randomBytes(6).toString('hex')}`
      };
      this.state.devices.push(device);
    } else {
      device.online = true;
      device.lastSeenAt = now;
      if (hardwareSummary) device.hardwareSummary = hardwareSummary;
      if (bootMode) device.bootMode = bootMode;
    }
    this.save();
    return device;
  }

  regeneratePairingCode(): string {
    const num = Math.floor(100 + Math.random() * 900);
    this.state.pairingCode = `PEP-${num}`;
    this.save();
    return this.state.pairingCode;
  }

  pairNewDevice(code: string, name: string, bootMode: PairedDevice['bootMode']): PairedDevice | null {
    if (code.trim().toUpperCase() !== this.state.pairingCode.toUpperCase()) {
      return null;
    }
    const id = `dev-${crypto.randomBytes(3).toString('hex')}`;
    const device = this.touchDevice(id, 'x86_64 • Network-Booted Thin Client', bootMode);
    if (name.trim()) {
      device.name = name.trim();
      this.save();
    }
    return device;
  }

  addActivity(entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>): ActivityLogEntry {
    const full: ActivityLogEntry = {
      ...entry,
      id: `log-${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString()
    };
    this.state.activityLog.unshift(full);
    this.state.activityLog = this.state.activityLog.slice(0, 60);
    this.save();
    return full;
  }

  createApprovalRequest(params: {
    kidId: string;
    kidName: string;
    appId: string;
    appTitle: string;
    computeTier: PendingApproval['computeTier'];
    requestedReason: string;
    kind?: 'launch' | 'install';
    installRequest?: InstallCatalogRequest;
  }): PendingApproval {
    const reqKind = params.kind ?? 'launch';
    const existing = this.state.pendingApprovals.find(
      (a) =>
        a.kidId === params.kidId &&
        a.appId === params.appId &&
        (a.kind ?? 'launch') === reqKind &&
        a.status === 'pending'
    );
    if (existing) return existing;

    const approval: PendingApproval = {
      id: `apr-${crypto.randomBytes(4).toString('hex')}`,
      ...params,
      kind: reqKind,
      createdAt: new Date().toISOString(),
      status: 'pending'
    };
    this.state.pendingApprovals.unshift(approval);
    this.addActivity({
      kidId: params.kidId,
      kidName: params.kidName,
      kind: 'approval-request',
      summary:
        reqKind === 'install'
          ? `Requested parent approval to install ${params.appTitle}`
          : `Requested parent approval for ${params.appTitle}`,
      computeTier: params.computeTier
    });
    this.save();
    return approval;
  }

  resolveApproval(approvalId: string, decision: 'approved' | 'denied'): PendingApproval | null {
    const approval = this.state.pendingApprovals.find((a) => a.id === approvalId);
    if (!approval) return null;
    approval.status = decision;
    const profile = this.getProfile(approval.kidId);
    if (profile) {
      if (decision === 'approved') {
        if (!profile.approvedAppIds.includes(approval.appId)) {
          profile.approvedAppIds.push(approval.appId);
        }
        profile.blockedAppIds = profile.blockedAppIds.filter((id) => id !== approval.appId);
      } else if (!profile.blockedAppIds.includes(approval.appId)) {
        profile.blockedAppIds.push(approval.appId);
      }
    }
    this.addActivity({
      kidId: approval.kidId,
      kidName: approval.kidName,
      kind: 'approval-request',
      summary: `Parent ${decision} ${approval.kind === 'install' ? 'installing ' : ''}${approval.appTitle} for ${approval.kidName}`,
      computeTier: approval.computeTier
    });
    this.save();
    return approval;
  }

  approveAppForKid(kidId: string, appId: string): void {
    const profile = this.getProfile(kidId);
    if (!profile) return;
    if (!profile.approvedAppIds.includes(appId)) {
      profile.approvedAppIds.push(appId);
    }
    profile.blockedAppIds = profile.blockedAppIds.filter((id) => id !== appId);
    this.save();
  }

  updateBudgetCap(monthlyBudgetCapUsd: number): void {
    this.state.monthlyBudgetCapUsd = Math.max(0, Number(monthlyBudgetCapUsd));
    this.save();
  }

  // =========================================================================
  // Household Branding (v0.3)
  // =========================================================================
  getBranding(): { householdName: string; branding: HouseholdBranding } {
    return {
      householdName: this.state.name,
      branding: this.state.branding
    };
  }

  updateBranding(patch: BrandingUpdateInput): { householdName: string; branding: HouseholdBranding } {
    const cleanHouseholdName = sanitizeText(patch.householdName, 64);
    if (cleanHouseholdName) {
      this.state.name = cleanHouseholdName;
    }

    this.state.branding = sanitizeBranding(patch, this.state.branding);
    this.addActivity({
      kidId: 'parent-alex',
      kidName: 'Parent',
      kind: 'branding',
      summary: `Updated household branding (${this.state.branding.consoleTitle} • ${this.state.branding.accentColor}).`
    });
    this.save();
    return {
      householdName: this.state.name,
      branding: this.state.branding
    };
  }

  // =========================================================================
  // Cloud VM & Homelab Providers Configuration (v0.3)
  // =========================================================================
  getCloudProvidersState(): CloudProvidersState {
    this.syncSecretsIntoState();
    return this.state.cloudProviders;
  }

  updateCloudProvider(
    providerId: CloudProviderId,
    patch: CloudProviderUpdateRequest
  ): CloudProvidersState {
    this.syncSecretsIntoState();
    const status = this.state.cloudProviders.providers[providerId];

    if (patch.clearCredential === true) {
      this.secrets.clearCloudCredential(providerId);
    } else if (typeof patch.credential === 'string' && patch.credential.trim()) {
      this.secrets.setCloudCredential(providerId, patch.credential.trim());
    }

    if (typeof patch.enabled === 'boolean') {
      status.enabled = patch.enabled;
    }
    if (typeof patch.liveMode === 'boolean') {
      status.liveMode = patch.liveMode;
    }
    if (typeof patch.endpoint === 'string') {
      status.endpoint = patch.endpoint.trim();
    }
    if (typeof patch.webrtcUrl === 'string') {
      status.webrtcUrl = patch.webrtcUrl.trim();
    }
    if (typeof patch.appName === 'string') {
      status.appName = patch.appName.trim();
    }
    if (typeof patch.region === 'string') {
      status.region = patch.region.trim();
    }
    if (typeof patch.gpuType === 'string') {
      status.gpuType = patch.gpuType.trim();
    }
    if (typeof patch.maxPricePerHourUsd === 'number' && Number.isFinite(patch.maxPricePerHourUsd)) {
      status.maxPricePerHourUsd = Math.max(0, Number(patch.maxPricePerHourUsd.toFixed(2)));
    }

    this.syncSecretsIntoState();
    this.addActivity({
      kidId: 'parent-alex',
      kidName: 'Parent',
      kind: 'cloud-config',
      summary: `Updated ${CLOUD_PROVIDER_META_MAP[providerId].name} settings (${status.liveMode ? 'Live Mode' : 'Safe Sandbox'}).`
    });
    this.save();
    return this.state.cloudProviders;
  }

  updateCloudGlobalSettings(patch: {
    preferHomelabFirst?: boolean;
    autoTerminateMinutes?: number;
  }): CloudProvidersState {
    this.syncSecretsIntoState();
    if (typeof patch.preferHomelabFirst === 'boolean') {
      this.state.cloudProviders.preferHomelabFirst = patch.preferHomelabFirst;
    }
    if (typeof patch.autoTerminateMinutes === 'number' && Number.isFinite(patch.autoTerminateMinutes)) {
      this.state.cloudProviders.autoTerminateMinutes = Math.max(
        5,
        Math.min(240, Math.round(patch.autoTerminateMinutes))
      );
    }

    this.addActivity({
      kidId: 'parent-alex',
      kidName: 'Parent',
      kind: 'cloud-config',
      summary: `Updated cloud routing (Homelab first: ${this.state.cloudProviders.preferHomelabFirst ? 'ON' : 'OFF'}, auto-terminate: ${this.state.cloudProviders.autoTerminateMinutes}m).`
    });
    this.save();
    return this.state.cloudProviders;
  }

  recordCloudProviderTest(
    providerId: CloudProviderId,
    result: CloudProviderTestResult
  ): CloudProviderStatus {
    this.syncSecretsIntoState();
    const status = this.state.cloudProviders.providers[providerId];
    status.lastTestedAt = new Date().toISOString();
    status.lastTestOk = result.ok;
    status.lastTestMessage = result.message;
    status.latencyMs = result.latencyMs;
    this.syncSecretsIntoState();
    this.save();
    return status;
  }

  // =========================================================================
  // Kid Profiles (Create, Edit, Limits, Delete)
  // =========================================================================
  addProfile(input: {
    name: string;
    age: number;
    ageTier: KidProfile['ageTier'];
    avatarEmoji: string;
    avatarColor: string;
    pin: KidProfile['pin'];
    dailyLimitMinutes?: number;
    bedtimeHour?: number;
    allowedTiers?: ComputeTier[];
    schedule?: Partial<PlaytimeSchedule>;
    pinnedAppIds?: string[];
    favoriteCategories?: CatalogCategory[];
    favoriteTheme?: string;
  }): KidProfile {
    const cleanName = sanitizeText(input.name, 40) || 'Explorer';
    const id = `kid-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomBytes(2).toString('hex')}`;
    const defaultApproved =
      input.ageTier === 'explorer'
        ? ['pixel-sketch', 'math-rocket', 'story-studio', 'scratch-lab', 'minecraft-shaders']
        : ['pixel-sketch', 'math-rocket', 'story-studio', 'scratch-lab', 'safe-explorer', 'minecraft-shaders', 'blender-3d-maker'];
    const validPin = sanitizePinSymbols(input.pin) ?? ['triangle', 'circle', 'square', 'star'];

    const profile: KidProfile = {
      id,
      name: cleanName,
      age: Math.max(4, Math.min(99, Math.floor(input.age || 9))),
      ageTier: input.ageTier,
      avatarEmoji: sanitizeText(input.avatarEmoji, 8) || '🚀',
      avatarColor: sanitizeHexColor(input.avatarColor, '#0E8F90'),
      pin: validPin,
      dailyLimitMinutes: Math.max(
        10,
        Math.min(1440, Math.floor(input.dailyLimitMinutes ?? (input.ageTier === 'explorer' ? 90 : 120)))
      ),
      usedMinutesToday: 0,
      bedtimeHour: Math.max(
        1,
        Math.min(24, Math.floor(input.bedtimeHour ?? (input.ageTier === 'explorer' ? 21 : 22)))
      ),
      approvedAppIds: defaultApproved,
      blockedAppIds: [],
      favoriteTheme: sanitizeText(input.favoriteTheme, 40) || 'sunny-arcade',
      schedule: sanitizeSchedule(input.schedule, createDefaultPlaytimeSchedule(input.ageTier)),
      ...(Array.isArray(input.pinnedAppIds)
        ? {
            pinnedAppIds: Array.from(
              new Set(input.pinnedAppIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0))
            ).slice(0, 24)
          }
        : {}),
      ...(Array.isArray(input.favoriteCategories)
        ? {
            favoriteCategories: Array.from(
              new Set(
                input.favoriteCategories.filter((c): c is CatalogCategory =>
                  (VALID_CATALOG_CATEGORIES as readonly string[]).includes(c)
                )
              )
            )
          }
        : {}),
      ...(Array.isArray(input.allowedTiers)
        ? {
            allowedTiers: Array.from(
              new Set(
                input.allowedTiers.filter((t): t is ComputeTier =>
                  (VALID_COMPUTE_TIERS as readonly string[]).includes(t)
                )
              )
            )
          }
        : {})
    };

    const insertIdx = this.state.profiles.findIndex((p) => p.ageTier === 'parent');
    if (insertIdx >= 0) {
      this.state.profiles.splice(insertIdx, 0, profile);
    } else {
      this.state.profiles.push(profile);
    }

    this.addActivity({
      kidId: profile.id,
      kidName: profile.name,
      kind: 'profile',
      summary: `Parent added new ${profile.ageTier} profile for ${profile.name} (age ${profile.age}).`
    });
    this.save();
    return profile;
  }

  updateProfile(kidId: string, patch: KidProfileUpdateRequest): KidProfile | null {
    const profile = this.getProfile(kidId);
    if (!profile) return null;

    const cleanName = sanitizeText(patch.name, 40);
    if (cleanName) {
      profile.name = cleanName;
    }

    if (typeof patch.age === 'number' && Number.isFinite(patch.age)) {
      profile.age = Math.max(4, Math.min(99, Math.floor(patch.age)));
    }

    if (
      profile.ageTier !== 'parent' &&
      (patch.ageTier === 'explorer' || patch.ageTier === 'builder' || patch.ageTier === 'teen')
    ) {
      profile.ageTier = patch.ageTier;
    }

    const cleanEmoji = sanitizeText(patch.avatarEmoji, 8);
    if (cleanEmoji) {
      profile.avatarEmoji = cleanEmoji;
    }

    if (typeof patch.avatarColor === 'string') {
      profile.avatarColor = sanitizeHexColor(patch.avatarColor, profile.avatarColor);
    }

    const incomingPin = patch.pin ?? patch.pinSymbols;
    if (incomingPin !== undefined) {
      const validPin = sanitizePinSymbols(incomingPin);
      if (validPin) {
        profile.pin = validPin;
      }
    }

    if (typeof patch.dailyLimitMinutes === 'number' && Number.isFinite(patch.dailyLimitMinutes)) {
      profile.dailyLimitMinutes = Math.max(10, Math.min(1440, Math.floor(patch.dailyLimitMinutes)));
    }

    if (typeof patch.bedtimeHour === 'number' && Number.isFinite(patch.bedtimeHour)) {
      profile.bedtimeHour = Math.max(1, Math.min(24, Math.floor(patch.bedtimeHour)));
    }

    if (Array.isArray(patch.allowedTiers)) {
      profile.allowedTiers = Array.from(
        new Set(
          patch.allowedTiers.filter((t): t is ComputeTier =>
            (VALID_COMPUTE_TIERS as readonly string[]).includes(t)
          )
        )
      );
    }

    if (patch.schedule && typeof patch.schedule === 'object') {
      const baseSchedule = profile.schedule ?? createDefaultPlaytimeSchedule(profile.ageTier);
      profile.schedule = sanitizeSchedule(patch.schedule, baseSchedule);
    }

    if (Array.isArray(patch.pinnedAppIds)) {
      profile.pinnedAppIds = Array.from(
        new Set(
          patch.pinnedAppIds
            .filter((s): s is string => typeof s === 'string')
            .map((s) => s.trim())
            .filter(Boolean)
        )
      ).slice(0, 24);
    }

    if (Array.isArray(patch.favoriteCategories)) {
      profile.favoriteCategories = Array.from(
        new Set(
          patch.favoriteCategories.filter((c): c is CatalogCategory =>
            (VALID_CATALOG_CATEGORIES as readonly string[]).includes(c)
          )
        )
      );
    }

    const cleanTheme = sanitizeText(patch.favoriteTheme, 40);
    if (cleanTheme) {
      profile.favoriteTheme = cleanTheme;
    }

    if (Array.isArray(patch.approvedAppIds)) {
      profile.approvedAppIds = Array.from(
        new Set(patch.approvedAppIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0))
      );
    }

    if (Array.isArray(patch.blockedAppIds)) {
      profile.blockedAppIds = Array.from(
        new Set(patch.blockedAppIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0))
      );
    }

    this.addActivity({
      kidId: profile.id,
      kidName: profile.name,
      kind: 'profile',
      summary: `Parent updated profile settings for ${profile.name}.`
    });
    this.save();
    return profile;
  }

  deleteProfile(kidId: string): DeleteProfileResult {
    const idx = this.state.profiles.findIndex((p) => p.id === kidId);
    if (idx < 0) {
      return { deleted: false, status: 404, error: 'Profile not found' };
    }
    const target = this.state.profiles[idx];
    if (target.ageTier === 'parent') {
      return { deleted: false, status: 400, error: 'Cannot delete the parent profile' };
    }
    const kidProfiles = this.state.profiles.filter((p) => p.ageTier !== 'parent');
    if (kidProfiles.length <= 1) {
      return {
        deleted: false,
        status: 400,
        error: 'Cannot delete the last remaining kid profile'
      };
    }

    this.state.profiles.splice(idx, 1);
    this.state.pendingApprovals = this.state.pendingApprovals.filter(
      (a) => !(a.kidId === kidId && a.status === 'pending')
    );
    this.addActivity({
      kidId: 'parent-alex',
      kidName: 'Parent',
      kind: 'profile',
      summary: `Parent removed kid profile "${target.name}".`
    });
    this.save();
    return { deleted: true };
  }

  updateProfileLimits(kidId: string, updates: Partial<Pick<KidProfile, 'dailyLimitMinutes' | 'bedtimeHour' | 'approvedAppIds' | 'blockedAppIds'>>): KidProfile | null {
    const profile = this.getProfile(kidId);
    if (!profile) return null;
    if (typeof updates.dailyLimitMinutes === 'number') {
      profile.dailyLimitMinutes = Math.max(15, updates.dailyLimitMinutes);
    }
    if (typeof updates.bedtimeHour === 'number') {
      profile.bedtimeHour = Math.min(24, Math.max(17, updates.bedtimeHour));
    }
    if (updates.approvedAppIds) profile.approvedAppIds = updates.approvedAppIds;
    if (updates.blockedAppIds) profile.blockedAppIds = updates.blockedAppIds;
    this.save();
    return profile;
  }

  upsertSession(session: ActiveSession): void {
    const idx = this.state.activeSessions.findIndex((s) => s.id === session.id);
    if (idx >= 0) {
      this.state.activeSessions[idx] = session;
    } else {
      this.state.activeSessions.unshift(session);
    }
    this.save();
  }

  getSession(sessionId: string): ActiveSession | undefined {
    return this.state.activeSessions.find((s) => s.id === sessionId);
  }

  accrueSpend(amountUsd: number): void {
    if (amountUsd <= 0) return;
    this.state.monthlySpendUsd = Number((this.state.monthlySpendUsd + amountUsd).toFixed(4));
    this.save();
  }
}
