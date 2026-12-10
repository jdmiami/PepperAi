import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AI_PROVIDER_META,
  DEFAULT_MINI_BROWSER_BOOKMARKS,
  PEPPER_CATALOG,
  createDefaultAiProvidersState,
  maskApiKey,
  type ActiveSession,
  type ActivityLogEntry,
  type AiProviderId,
  type AiProviderKeyStatus,
  type AiProvidersState,
  type CatalogItem,
  type HouseholdState,
  type InstallCatalogRequest,
  type KidProfile,
  type MiniBrowserBookmark,
  type PairedDevice,
  type PendingApproval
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
        favoriteTheme: 'sunny-arcade'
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
        favoriteTheme: 'ocean-forge'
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

    const bookmarks =
      Array.isArray(raw.miniBrowserBookmarks) && raw.miniBrowserBookmarks.length > 0
        ? raw.miniBrowserBookmarks
        : DEFAULT_MINI_BROWSER_BOOKMARKS.map((bm) => ({ ...bm }));

    return {
      ...defaults,
      ...raw,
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

  addProfile(input: {
    name: string;
    age: number;
    ageTier: KidProfile['ageTier'];
    avatarEmoji: string;
    avatarColor: string;
    pin: KidProfile['pin'];
    dailyLimitMinutes?: number;
    bedtimeHour?: number;
  }): KidProfile {
    const id = `kid-${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomBytes(2).toString('hex')}`;
    const defaultApproved =
      input.ageTier === 'explorer'
        ? ['pixel-sketch', 'math-rocket', 'story-studio', 'scratch-lab', 'minecraft-shaders']
        : ['pixel-sketch', 'math-rocket', 'story-studio', 'scratch-lab', 'safe-explorer', 'minecraft-shaders', 'blender-3d-maker'];

    const profile: KidProfile = {
      id,
      name: input.name.trim(),
      age: Math.max(4, Math.min(99, input.age)),
      ageTier: input.ageTier,
      avatarEmoji: input.avatarEmoji || '🚀',
      avatarColor: input.avatarColor || '#0E8F90',
      pin: input.pin.length === 4 ? input.pin : ['triangle', 'circle', 'square', 'star'],
      dailyLimitMinutes: input.dailyLimitMinutes ?? (input.ageTier === 'explorer' ? 90 : 120),
      usedMinutesToday: 0,
      bedtimeHour: input.bedtimeHour ?? (input.ageTier === 'explorer' ? 21 : 22),
      approvedAppIds: defaultApproved,
      blockedAppIds: [],
      favoriteTheme: 'sunny-arcade'
    };

    this.state.profiles.splice(Math.max(0, this.state.profiles.length - 1), 0, profile);
    this.addActivity({
      kidId: profile.id,
      kidName: profile.name,
      kind: 'login',
      summary: `Parent added new ${profile.ageTier} profile for ${profile.name} (age ${profile.age}).`
    });
    this.save();
    return profile;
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
