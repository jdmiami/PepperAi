import {
  AI_PROVIDER_LIST,
  AI_PROVIDER_META,
  CLOUD_PROVIDER_IDS,
  CLOUD_PROVIDER_META,
  CURATED_STORE_APPS,
  DEFAULT_MINI_BROWSER_BOOKMARKS,
  createDefaultAiProvidersState,
  createDefaultCloudProvidersState,
  createDefaultHouseholdBranding,
  type ActiveSession,
  type AiProviderId,
  type AiProviderKeyStatus,
  type AiProviderMeta,
  type AiProvidersState,
  type BootManifest,
  type CatalogItem,
  type CloudProviderId,
  type CloudProviderMeta,
  type CloudProvidersState,
  type CloudProviderStatus,
  type CloudProviderTestResult,
  type CloudProviderUpdateRequest,
  type ComputeTier,
  type HarnessStatusSnapshot,
  type HarnessStreamLaunchPayload,
  type HarnessStreamLaunchResult,
  type HarnessStreamStopResult,
  type HouseholdBranding,
  type HouseholdState,
  type InstallCatalogRequest,
  type InstallRecipe,
  type InstallResult,
  type KidProfile,
  type KidProfileUpdateRequest,
  type MiniBrowserBookmark,
  type PairedDevice,
  type PendingApproval,
  type PepperAskResponse,
  type PinSymbol,
  type PlaytimeSchedule,
  type ProviderConfigSummary,
  type SafetyEvaluation,
  type VaultCredentialEntry,
  type VaultEntryKind,
  type VaultUnlockedSecret
} from '@pepperai/shared';

const API_BASE = '';
const HARNESS_DAEMON_BASE = 'http://127.0.0.1:4322';
const HARNESS_TIMEOUT_MS = 1200;

export type CatalogItemWithPolicy = CatalogItem & { policy: SafetyEvaluation };

export type PepperAskExtendedResponse = PepperAskResponse & {
  installResult?: InstallResult;
};

export interface DeviceHandshakeResponse {
  online: boolean;
  device: PairedDevice;
  household: {
    id: string;
    name: string;
    pairingCode: string;
    monthlyBudgetCapUsd: number;
    monthlySpendUsd: number;
    branding?: HouseholdBranding;
  };
  branding?: HouseholdBranding;
  profiles: Array<Omit<KidProfile, 'pin'>>;
}

export interface ParentOverviewResponse {
  household: HouseholdState;
  liveCloudProvisioning: boolean;
  providers: ProviderConfigSummary[];
  gpuAiCatalog: {
    source: 'live' | 'fallback';
    types: Array<{ gpu_type: string; vram_gb?: number; min_price_per_hour?: number; available?: boolean }>;
  };
  catalog: CatalogItem[];
  branding?: HouseholdBranding;
  cloudProviders?: CloudProvidersState;
  cloudProvidersMeta?: CloudProviderMeta[];
}

export interface CloudProvidersResponse {
  state: CloudProvidersState;
  providers: CloudProviderMeta[];
  gpuAiCatalog?: ParentOverviewResponse['gpuAiCatalog'];
}

export interface BrandingResponse {
  branding: HouseholdBranding;
  householdName?: string;
}

export interface UpdateBrandingPayload extends Partial<HouseholdBranding> {
  householdName?: string;
}

export interface AddKidProfilePayload {
  name: string;
  age: number;
  ageTier: 'explorer' | 'builder' | 'teen';
  avatarEmoji: string;
  avatarColor?: string;
  pin: PinSymbol[];
  pinSymbols?: PinSymbol[];
  dailyLimitMinutes?: number;
  bedtimeHour?: number;
  allowedTiers?: ComputeTier[];
  schedule?: PlaytimeSchedule;
  pinnedAppIds?: string[];
}

export interface StoreCatalogResponse {
  curated: CatalogItem[];
  installed: CatalogItem[];
  installedIds: string[];
}

export interface GithubRepoInspectResponse {
  owner: string;
  repo: string;
  fullName: string;
  repoUrl: string;
  description: string;
  stars: number;
  language: string;
  defaultBranch?: string;
  topics?: string[];
  detectedStack: string;
  suggestedTitle: string;
  suggestedCategory: CatalogItem['category'];
  suggestedTier: ComputeTier;
  recipe: InstallRecipe;
  liveMetadata: boolean;
}

export interface AiProvidersResponse {
  state: AiProvidersState;
  providers: AiProviderMeta[];
  activeMeta: AiProviderMeta;
}

export interface UpdateAiProviderPayload {
  apiKey?: string;
  clearApiKey?: boolean;
  model?: string;
  baseUrl?: string;
  accountConnected?: boolean;
  accountEmail?: string;
  setActive?: boolean;
}

export interface TestAiProviderResponse {
  ok: boolean;
  providerId: AiProviderId;
  latencyMs: number;
  message: string;
  status?: AiProviderKeyStatus;
  state?: AiProvidersState;
}

export interface DetectApiKeyResponse {
  detectedProvider: AiProviderId | null;
  providerMeta?: AiProviderMeta | null;
  saved: boolean;
  activeProvider?: AiProviderId;
  maskedKey?: string;
  message: string;
  state?: AiProvidersState;
}

export interface AddMiniBrowserBookmarkPayload {
  title: string;
  url: string;
  category?: MiniBrowserBookmark['category'];
  description?: string;
  requiresExternalAuthWindow?: boolean;
  providerHint?: AiProviderId;
}

export interface VaultStatusResponse {
  configured: boolean;
  unlocked: boolean;
  username?: string;
  entryCount: number;
}

export interface VaultAuthResponse {
  token: string;
  username: string;
  expiresAt?: string;
}

export interface AddVaultEntryPayload {
  label: string;
  kind: VaultEntryKind;
  portalUrl?: string;
  username?: string;
  secretValue: string;
  providerId?: AiProviderId;
  notes?: string;
}

export interface HarnessMiniBrowserResult {
  launched: boolean;
  mode: 'chromium-kiosk-popup' | 'browser-fallback';
  url: string;
  note: string;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) }
  });
  const raw = await res.text();
  let data: Record<string, unknown> = {};
  if (raw) {
    try {
      data = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      data = { error: raw.slice(0, 180) };
    }
  }
  if (!res.ok) {
    const msg = typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw Object.assign(new Error(msg), { data, status: res.status });
  }
  return data as T;
}

function normalizeAiState(raw: Record<string, unknown>): AiProvidersState {
  const candidate = (raw.state ?? raw.aiProviders ?? raw) as Partial<AiProvidersState> | undefined;
  const fallback = createDefaultAiProvidersState();
  if (!candidate || !candidate.providers) {
    return fallback;
  }
  const activeProvider =
    candidate.activeProvider && candidate.activeProvider in AI_PROVIDER_META
      ? candidate.activeProvider
      : fallback.activeProvider;
  const mergedProviders = { ...fallback.providers };
  for (const id of Object.keys(mergedProviders) as AiProviderId[]) {
    const incoming = candidate.providers[id];
    if (incoming) {
      mergedProviders[id] = { ...mergedProviders[id], ...incoming };
    }
  }
  return {
    activeProvider,
    providers: mergedProviders
  };
}

function normalizeCloudProvidersState(raw: Record<string, unknown>): CloudProvidersState {
  const candidate = (raw.state ?? raw.cloudProviders ?? raw) as Partial<CloudProvidersState> | undefined;
  const fallback = createDefaultCloudProvidersState();
  if (!candidate || !candidate.providers) {
    return fallback;
  }
  const mergedProviders = { ...fallback.providers };
  for (const id of CLOUD_PROVIDER_IDS) {
    const incoming = candidate.providers[id];
    if (incoming) {
      mergedProviders[id] = { ...mergedProviders[id], ...incoming };
    }
  }
  return {
    providers: mergedProviders,
    preferHomelabFirst:
      typeof candidate.preferHomelabFirst === 'boolean'
        ? candidate.preferHomelabFirst
        : fallback.preferHomelabFirst,
    autoTerminateMinutes:
      typeof candidate.autoTerminateMinutes === 'number' && Number.isFinite(candidate.autoTerminateMinutes)
        ? candidate.autoTerminateMinutes
        : fallback.autoTerminateMinutes
  };
}

function normalizeBrandingResponse(raw: Record<string, unknown>): BrandingResponse {
  const fallback = createDefaultHouseholdBranding();
  const candidate = (raw.branding ?? raw) as Partial<HouseholdBranding> | undefined;
  const branding: HouseholdBranding = {
    consoleTitle:
      typeof candidate?.consoleTitle === 'string' && candidate.consoleTitle.trim()
        ? candidate.consoleTitle
        : fallback.consoleTitle,
    tagline:
      typeof candidate?.tagline === 'string' && candidate.tagline.trim()
        ? candidate.tagline
        : fallback.tagline,
    mascotName:
      typeof candidate?.mascotName === 'string' && candidate.mascotName.trim()
        ? candidate.mascotName
        : fallback.mascotName,
    accentColor:
      typeof candidate?.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(candidate.accentColor)
        ? candidate.accentColor
        : fallback.accentColor,
    secondaryColor:
      typeof candidate?.secondaryColor === 'string' && /^#[0-9a-f]{6}$/i.test(candidate.secondaryColor)
        ? candidate.secondaryColor
        : fallback.secondaryColor,
    welcomeMessage:
      typeof candidate?.welcomeMessage === 'string' && candidate.welcomeMessage.trim()
        ? candidate.welcomeMessage
        : fallback.welcomeMessage
  };
  const householdName =
    typeof raw.householdName === 'string'
      ? raw.householdName
      : typeof raw.name === 'string'
        ? raw.name
        : undefined;
  return { branding, householdName };
}

const HARNESS_SESSION_STORAGE_KEY = 'pepper_thin_client_harness';

/**
 * Detects whether the UI is running inside the bare-metal Cage thin-client kiosk
 * (which launches Chromium with `?harness=1`) and persists that flag in `sessionStorage`
 * across in-app navigations. Standard desktop browsers return `false` so mounting
 * panels never emit spurious `net::ERR_CONNECTION_REFUSED` console errors against
 * `http://127.0.0.1:4322`.
 */
export function isThinClientHarnessMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const explicit = params.get('harness');
    if (explicit === '1' || explicit === 'true') {
      window.sessionStorage.setItem(HARNESS_SESSION_STORAGE_KEY, '1');
      return true;
    }
    if (explicit === '0' || explicit === 'false') {
      window.sessionStorage.removeItem(HARNESS_SESSION_STORAGE_KEY);
      return false;
    }
    return window.sessionStorage.getItem(HARNESS_SESSION_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Fetches live hardware & streaming readiness from the local thin-client Rust harness daemon
 * (`GET http://127.0.0.1:4322/status`) with a 1.2s timeout when running in thin-client
 * `?harness=1` mode (or when `force: true` is passed). Returns `null` cleanly on desktop
 * browsers without emitting `ERR_CONNECTION_REFUSED`.
 */
export async function fetchHarnessStatus(options?: { force?: boolean }): Promise<HarnessStatusSnapshot | null> {
  if (typeof window === 'undefined') return null;
  if (!options?.force && !isThinClientHarnessMode()) return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), HARNESS_TIMEOUT_MS);
  try {
    const res = await fetch(`${HARNESS_DAEMON_BASE}/status`, {
      method: 'GET',
      signal: controller.signal
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as Partial<HarnessStatusSnapshot>;
    return {
      deviceId: raw.deviceId ?? 'thin-client',
      controlPlaneUrl: raw.controlPlaneUrl ?? '',
      online: Boolean(raw.online ?? true),
      latencyMs: typeof raw.latencyMs === 'number' ? raw.latencyMs : null,
      bootMode: raw.bootMode ?? 'pepper-seed',
      cpuCores: typeof raw.cpuCores === 'number' ? raw.cpuCores : 4,
      cpuModel: raw.cpuModel ?? 'Thin Client CPU',
      memoryTotalMb: typeof raw.memoryTotalMb === 'number' ? raw.memoryTotalMb : 4096,
      interfaces: Array.isArray(raw.interfaces) ? raw.interfaces : [],
      hydratedModuleCount: typeof raw.hydratedModuleCount === 'number' ? raw.hydratedModuleCount : 0,
      guiKioskAvailable: Boolean(raw.guiKioskAvailable),
      stage1Profile: raw.stage1Profile === 'gui' ? 'gui' : 'headless',
      moonlightAvailable: Boolean(raw.moonlightAvailable),
      moonlightBinary: typeof raw.moonlightBinary === 'string' ? raw.moonlightBinary : null,
      wireguardAvailable: Boolean(raw.wireguardAvailable),
      activeStream: raw.activeStream ?? null
    };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Launches a native hardware-accelerated Moonlight + ephemeral WireGuard stream via
 * `POST http://127.0.0.1:4322/launch` (1.2s timeout) when thin-client `?harness=1` mode
 * is active. Returns `null` cleanly in desktop Browser Preview mode without console errors.
 */
export async function launchNativeHarnessStream(
  payload: HarnessStreamLaunchPayload,
  options?: { force?: boolean }
): Promise<HarnessStreamLaunchResult | null> {
  if (typeof window === 'undefined') return null;
  if (!options?.force && !isThinClientHarnessMode()) return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), HARNESS_TIMEOUT_MS);
  try {
    const res = await fetch(`${HARNESS_DAEMON_BASE}/launch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (!res.ok) return null;
    return (await res.json()) as HarnessStreamLaunchResult;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Stops any active native Moonlight process and tears down the ephemeral WireGuard tunnel
 * via `POST http://127.0.0.1:4322/stream/stop` (1.2s timeout) when thin-client `?harness=1`
 * mode is active. Returns `null` silently on desktop browsers.
 */
export async function stopNativeHarnessStream(options?: { force?: boolean }): Promise<HarnessStreamStopResult | null> {
  if (typeof window === 'undefined') return null;
  if (!options?.force && !isThinClientHarnessMode()) return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), HARNESS_TIMEOUT_MS);
  try {
    const res = await fetch(`${HARNESS_DAEMON_BASE}/stream/stop`, {
      method: 'POST',
      signal: controller.signal
    });
    if (!res.ok) return null;
    return (await res.json()) as HarnessStreamStopResult;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Attempts to open a URL inside the bare-metal Cage/Wayland kiosk via the local
 * thin-client Rust harness daemon (`POST http://127.0.0.1:4322/mini-browser/open`)
 * when running in thin-client `?harness=1` mode. Cleanly falls back to a sized 980×720
 * browser Secure Auth popup window when running outside the thin-client OS.
 */
export async function openHarnessMiniBrowser(rawUrl: string): Promise<HarnessMiniBrowserResult> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) {
    return {
      launched: false,
      mode: 'browser-fallback',
      url,
      note: 'Only https:// and http:// URLs can open in an external Secure Auth window.'
    };
  }

  if (isThinClientHarnessMode()) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1000);
    try {
      const res = await fetch(`${HARNESS_DAEMON_BASE}/mini-browser/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
        signal: controller.signal
      });
      if (res.ok) {
        const payload = (await res.json()) as Partial<HarnessMiniBrowserResult>;
        if (payload.launched) {
          return {
            launched: true,
            mode: 'chromium-kiosk-popup',
            url: payload.url || url,
            note: payload.note || 'Opened in PepperAi Kiosk Secure Auth Window.'
          };
        }
      }
    } catch {
      // Fall through to standard popup window
    } finally {
      window.clearTimeout(timer);
    }
  }

  const features = 'width=980,height=720,resizable=yes,scrollbars=yes,noopener,noreferrer';
  const popup = typeof window !== 'undefined' ? window.open(url, 'pepperai-secure-auth', features) : null;
  return {
    launched: Boolean(popup),
    mode: 'browser-fallback',
    url,
    note: popup
      ? 'Opened in Secure Auth Window (980×720). Sign in there, then copy/paste any API key below.'
      : 'Popup window was blocked by your browser — allow popups or open the portal link directly.'
  };
}

export const pepperApi = {
  isThinClientHarnessMode,
  openHarnessMiniBrowser,
  fetchHarnessStatus,
  launchNativeHarnessStream,
  stopNativeHarnessStream,

  fetchBootManifest(deviceId = 'dev-living-room'): Promise<BootManifest> {
    return requestJson<BootManifest>(`/api/v1/boot/manifest?deviceId=${encodeURIComponent(deviceId)}`);
  },

  deviceHandshake(deviceId = 'dev-living-room'): Promise<DeviceHandshakeResponse> {
    return requestJson<DeviceHandshakeResponse>('/api/v1/auth/device-handshake', {
      method: 'POST',
      body: JSON.stringify({
        deviceId,
        bootMode: 'pepper-seed-wifi',
        hardwareSummary: `${navigator.hardwareConcurrency || 4} cores • Thin Client Stage 1 RAM`
      })
    });
  },

  kidLogin(kidId: string, pin: PinSymbol[]): Promise<{
    authenticated: boolean;
    sessionToken: string;
    profile: Omit<KidProfile, 'pin'>;
    catalog: CatalogItemWithPolicy[];
  }> {
    return requestJson('/api/v1/auth/kid-login', {
      method: 'POST',
      body: JSON.stringify({ kidId, pin })
    });
  },

  fetchCatalog(kidId: string): Promise<{ items: CatalogItemWithPolicy[] }> {
    return requestJson(`/api/v1/catalog?kidId=${encodeURIComponent(kidId)}`);
  },

  askPepper(params: {
    kidId: string;
    prompt: string;
    autoLaunch?: boolean;
    inGameContext?: string;
  }): Promise<PepperAskExtendedResponse> {
    return requestJson('/api/v1/pepper/ask', {
      method: 'POST',
      body: JSON.stringify(params)
    });
  },

  launchApp(kidId: string, appId: string): Promise<{ session: ActiveSession }> {
    return requestJson('/api/v1/sessions/launch', {
      method: 'POST',
      body: JSON.stringify({ kidId, appId })
    });
  },

  suspendSession(sessionId: string): Promise<{ session: ActiveSession }> {
    return requestJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/suspend`, { method: 'POST' });
  },

  terminateSession(sessionId: string): Promise<{ session: ActiveSession }> {
    return requestJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/terminate`, { method: 'POST' });
  },

  subscribeSession(sessionId: string, onUpdate: (session: ActiveSession) => void): () => void {
    const es = new EventSource(`${API_BASE}/api/v1/sessions/${encodeURIComponent(sessionId)}/events`);
    es.onmessage = (evt) => {
      try {
        onUpdate(JSON.parse(evt.data) as ActiveSession);
      } catch {
        // ignore heartbeat
      }
    };
    return () => es.close();
  },

  fetchParentOverview(): Promise<ParentOverviewResponse> {
    return requestJson('/api/v1/parent/overview');
  },

  resolveApproval(approvalId: string, decision: 'approved' | 'denied'): Promise<{
    approval: PendingApproval;
    installedApp?: CatalogItem;
    installResult?: InstallResult;
  }> {
    return requestJson(`/api/v1/parent/approvals/${encodeURIComponent(approvalId)}`, {
      method: 'POST',
      body: JSON.stringify({ decision })
    });
  },

  updateBudget(payload: { monthlyBudgetCapUsd?: number; liveCloudProvisioning?: boolean }) {
    return requestJson('/api/v1/parent/budget', {
      method: 'PATCH',
      body: JSON.stringify(payload)
    });
  },

  updateProfileLimits(kidId: string, payload: { dailyLimitMinutes?: number; bedtimeHour?: number }) {
    return requestJson(`/api/v1/parent/profiles/${encodeURIComponent(kidId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    });
  },

  addKidProfile(payload: AddKidProfilePayload): Promise<{ profile: KidProfile; profiles?: KidProfile[] }> {
    return requestJson('/api/v1/parent/profiles', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  updateKidProfile(
    kidId: string,
    patch: KidProfileUpdateRequest
  ): Promise<{ profile: KidProfile; profiles?: KidProfile[] }> {
    return requestJson(`/api/v1/parent/profiles/${encodeURIComponent(kidId)}`, {
      method: 'PUT',
      body: JSON.stringify(patch)
    });
  },

  deleteKidProfile(
    kidId: string
  ): Promise<{ deleted?: boolean; removed?: boolean; kidId?: string; profiles?: KidProfile[] }> {
    return requestJson(`/api/v1/parent/profiles/${encodeURIComponent(kidId)}`, {
      method: 'DELETE'
    });
  },

  regeneratePairingCode(): Promise<{ pairingCode: string }> {
    return requestJson('/api/v1/parent/pairing-code', { method: 'POST' });
  },

  // =========================================================================
  // v0.2 Store, GitHub Repo & Custom App Installer API
  // =========================================================================
  async fetchStore(): Promise<StoreCatalogResponse> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/store');
    const curated = Array.isArray(raw.curatedApps)
      ? (raw.curatedApps as CatalogItem[])
      : Array.isArray(raw.curated)
        ? (raw.curated as CatalogItem[])
        : Array.isArray(raw.storeCatalog)
          ? (raw.storeCatalog as CatalogItem[])
          : CURATED_STORE_APPS;
    const installed = Array.isArray(raw.installedApps)
      ? (raw.installedApps as CatalogItem[])
      : Array.isArray(raw.installed)
        ? (raw.installed as CatalogItem[])
        : [];
    const installedIds = Array.isArray(raw.installedIds)
      ? (raw.installedIds as string[])
      : installed.map((a) => a.id);
    return { curated, installed, installedIds };
  },

  async inspectGithubRepo(repo: string): Promise<GithubRepoInspectResponse> {
    const outer = await requestJson<Record<string, unknown>>('/api/v1/store/inspect-github', {
      method: 'POST',
      body: JSON.stringify({ repo })
    });
    const raw = ((outer.inspection as Record<string, unknown> | undefined) ?? outer) as Record<string, unknown>;
    const recipe = (raw.recipe ?? raw.installRecipe ?? {
      sourceType: 'github-repo',
      sourceRef: String(raw.fullName ?? repo),
      repoUrl: String(raw.repoUrl ?? raw.url ?? ''),
      detectedStack: String(raw.detectedStack ?? 'Linux CLI'),
      installCommands: []
    }) as InstallRecipe;
    const fullName = String(raw.fullName ?? `${raw.owner ?? ''}/${raw.repo ?? ''}`);
    const [fallbackOwner = '', fallbackRepo = ''] = fullName.split('/');
    return {
      owner: String(raw.owner ?? fallbackOwner),
      repo: String(raw.repo ?? fallbackRepo),
      fullName,
      repoUrl: String(raw.repoUrl ?? raw.url ?? recipe.repoUrl ?? `https://github.com/${fullName}`),
      description: String(raw.description ?? 'Open-source GitHub repository ready for PepperAi Cloud VM hydration.'),
      stars: typeof raw.stars === 'number' ? raw.stars : 0,
      language: String(raw.language ?? 'Multi-language'),
      defaultBranch: typeof raw.defaultBranch === 'string' ? raw.defaultBranch : undefined,
      topics: Array.isArray(raw.topics) ? (raw.topics as string[]) : undefined,
      detectedStack: String(raw.detectedStack ?? recipe.detectedStack ?? 'Linux App'),
      suggestedTitle: String(raw.suggestedTitle ?? raw.title ?? fallbackRepo ?? fullName),
      suggestedCategory: (raw.suggestedCategory as CatalogItem['category']) ?? 'create',
      suggestedTier: (raw.suggestedComputeTier as ComputeTier) ?? (raw.suggestedTier as ComputeTier) ?? 'tier1-linux-cpu',
      recipe,
      liveMetadata: Boolean(raw.fetchedLive ?? raw.liveMetadata ?? true)
    };
  },

  async installStoreApp(req: InstallCatalogRequest): Promise<InstallResult> {
    const payload = {
      ...req,
      curatedAppId: req.storeAppId
    };
    const raw = await requestJson<Record<string, unknown>>('/api/v1/store/install', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    const installed = Boolean(raw.installed);
    const approvalRequest = raw.approvalRequest as PendingApproval | undefined;
    const status: InstallResult['status'] =
      raw.status === 'installed' || raw.status === 'pending-approval' || raw.status === 'blocked'
        ? raw.status
        : installed
          ? 'installed'
          : approvalRequest || raw.approvalRequired
            ? 'pending-approval'
            : 'blocked';
    return {
      installed,
      status,
      app: raw.app as CatalogItem | undefined,
      approvalRequest,
      safety: (raw.safety as SafetyEvaluation) ?? {
        allowed: installed,
        requiresParentApproval: status === 'pending-approval'
      },
      message:
        typeof raw.message === 'string'
          ? raw.message
          : installed
            ? 'App installed and added to your Console Shelf!'
            : 'Request sent to the Parent Portal for approval.'
    };
  },

  uninstallStoreApp(appId: string): Promise<{ removed: boolean; appId?: string; installedApps?: CatalogItem[] }> {
    return requestJson(`/api/v1/store/installed/${encodeURIComponent(appId)}`, {
      method: 'DELETE'
    });
  },

  // =========================================================================
  // v0.2 Multi-AI Accounts, ChatGPT Subscription & Gemini/API Hub
  // =========================================================================
  async fetchAiProviders(): Promise<AiProvidersResponse> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/ai/providers');
    const state = normalizeAiState(raw);
    const providers = Array.isArray(raw.providers)
      ? (raw.providers as AiProviderMeta[])
      : Array.isArray(raw.meta)
        ? (raw.meta as AiProviderMeta[])
        : AI_PROVIDER_LIST;
    return {
      state,
      providers,
      activeMeta: (raw.activeProviderMeta as AiProviderMeta | undefined) ?? AI_PROVIDER_META[state.activeProvider]
    };
  },

  async updateAiProvider(
    providerId: AiProviderId,
    payload: UpdateAiProviderPayload
  ): Promise<{ state: AiProvidersState; provider: AiProviderKeyStatus }> {
    const raw = await requestJson<Record<string, unknown>>(
      `/api/v1/ai/providers/${encodeURIComponent(providerId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload)
      }
    );
    const state = normalizeAiState(raw);
    return {
      state,
      provider: (raw.provider as AiProviderKeyStatus | undefined) ?? state.providers[providerId]
    };
  },

  async setActiveAiProvider(providerId: AiProviderId): Promise<{ state: AiProvidersState }> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/ai/providers/active', {
      method: 'POST',
      body: JSON.stringify({ providerId })
    });
    return { state: normalizeAiState(raw) };
  },

  async testAiProvider(providerId: AiProviderId): Promise<TestAiProviderResponse> {
    const raw = await requestJson<Record<string, unknown>>(
      `/api/v1/ai/providers/${encodeURIComponent(providerId)}/test`,
      { method: 'POST' }
    );
    return {
      ok: Boolean(raw.ok),
      providerId,
      latencyMs: typeof raw.latencyMs === 'number' ? raw.latencyMs : 0,
      message: typeof raw.message === 'string' ? raw.message : raw.ok ? 'Connection healthy.' : 'Test failed.',
      status: raw.status as AiProviderKeyStatus | undefined,
      state: raw.state || raw.aiProviders ? normalizeAiState(raw) : undefined
    };
  },

  async detectAndSaveApiKey(
    rawKey: string,
    saveToProvider = true,
    setActive = true
  ): Promise<DetectApiKeyResponse> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/ai/detect-key', {
      method: 'POST',
      body: JSON.stringify({ rawKey, saveToProvider, setActive })
    });
    const detected = (raw.detectedProvider ?? raw.providerId ?? null) as AiProviderId | null;
    const state = raw.state || raw.aiProviders ? normalizeAiState(raw) : undefined;
    return {
      detectedProvider: detected,
      providerMeta: (raw.providerMeta as AiProviderMeta | null | undefined) ?? (detected ? AI_PROVIDER_META[detected] : null),
      saved: Boolean(raw.saved ?? (saveToProvider && detected)),
      activeProvider: (raw.activeProvider as AiProviderId | undefined) ?? state?.activeProvider,
      maskedKey: typeof raw.maskedKey === 'string' ? raw.maskedKey : undefined,
      message:
        typeof raw.message === 'string'
          ? raw.message
          : detected
            ? `Saved ${AI_PROVIDER_META[detected].name}`
            : 'Could not recognize API key format.',
      state
    };
  },

  // =========================================================================
  // v0.2 Built-in Mini Browser Bookmarks API
  // =========================================================================
  async fetchMiniBrowserBookmarks(): Promise<{ bookmarks: MiniBrowserBookmark[] }> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/mini-browser/bookmarks');
    const bookmarks = Array.isArray(raw.bookmarks)
      ? (raw.bookmarks as MiniBrowserBookmark[])
      : DEFAULT_MINI_BROWSER_BOOKMARKS;
    return { bookmarks };
  },

  async addMiniBrowserBookmark(
    payload: AddMiniBrowserBookmarkPayload
  ): Promise<{ bookmark?: MiniBrowserBookmark; bookmarks?: MiniBrowserBookmark[] }> {
    return requestJson('/api/v1/mini-browser/bookmarks', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  deleteMiniBrowserBookmark(id: string): Promise<{ removed?: boolean; id?: string; bookmarks?: MiniBrowserBookmark[] }> {
    return requestJson(`/api/v1/mini-browser/bookmarks/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  },

  // =========================================================================
  // v0.2 Parent Password-Protected Key & Portal Vault API
  // =========================================================================
  async fetchVaultStatus(token?: string): Promise<VaultStatusResponse> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/vault/status', {
      headers: token ? { 'X-Pepper-Vault-Token': token } : undefined
    });
    return {
      configured: Boolean(raw.configured ?? raw.vaultConfigured),
      unlocked: Boolean(raw.unlocked),
      username: typeof raw.username === 'string' ? raw.username : undefined,
      entryCount: typeof raw.entryCount === 'number' ? raw.entryCount : 0
    };
  },

  async setupVault(username: string, password: string): Promise<VaultAuthResponse> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/vault/setup', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    return {
      token: String(raw.vaultToken ?? raw.token ?? ''),
      username: String(raw.username ?? username),
      expiresAt: typeof raw.expiresAt === 'string' ? raw.expiresAt : undefined
    };
  },

  async unlockVault(username: string, password: string): Promise<VaultAuthResponse> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/vault/unlock', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    return {
      token: String(raw.vaultToken ?? raw.token ?? ''),
      username: String(raw.username ?? username),
      expiresAt: typeof raw.expiresAt === 'string' ? raw.expiresAt : undefined
    };
  },

  async fetchVaultEntries(token: string): Promise<{ entries: VaultCredentialEntry[] }> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/vault/entries', {
      headers: { 'X-Pepper-Vault-Token': token }
    });
    return {
      entries: Array.isArray(raw.entries) ? (raw.entries as VaultCredentialEntry[]) : []
    };
  },

  async addVaultEntry(
    token: string,
    payload: AddVaultEntryPayload
  ): Promise<{ entry: VaultCredentialEntry; entries?: VaultCredentialEntry[] }> {
    return requestJson('/api/v1/vault/entries', {
      method: 'POST',
      headers: { 'X-Pepper-Vault-Token': token },
      body: JSON.stringify({
        label: payload.label,
        kind: payload.kind,
        portalUrl: payload.portalUrl,
        username: payload.username,
        providerId: payload.providerId,
        secret: payload.secretValue,
        notes: payload.notes
      })
    });
  },

  async revealVaultEntry(token: string, id: string): Promise<VaultUnlockedSecret> {
    const raw = await requestJson<Record<string, unknown>>(
      `/api/v1/vault/entries/${encodeURIComponent(id)}/reveal`,
      {
        method: 'POST',
        headers: { 'X-Pepper-Vault-Token': token }
      }
    );
    const nested = (raw.revealed ?? raw.entry ?? raw) as Record<string, unknown>;
    const secret =
      typeof nested.secret === 'string'
        ? nested.secret
        : typeof raw.secret === 'string'
          ? raw.secret
          : '';
    return {
      id: String(nested.id ?? id),
      label: String(nested.label ?? ''),
      username: typeof nested.username === 'string' ? nested.username : undefined,
      secret
    };
  },

  deleteVaultEntry(token: string, id: string): Promise<{ removed?: boolean; id?: string; entries?: VaultCredentialEntry[] }> {
    return requestJson(`/api/v1/vault/entries/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'X-Pepper-Vault-Token': token }
    });
  },

  // =========================================================================
  // v0.3 Live Cloud Providers, Homelab Streaming & Native Moonlight Payload
  // =========================================================================
  async fetchCloudProviders(): Promise<CloudProvidersResponse> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/cloud/providers');
    const state = normalizeCloudProvidersState(raw);
    const providers = Array.isArray(raw.providers)
      ? (raw.providers as CloudProviderMeta[])
      : Array.isArray(raw.cloudProvidersMeta)
        ? (raw.cloudProvidersMeta as CloudProviderMeta[])
        : CLOUD_PROVIDER_META;
    return {
      state,
      providers,
      gpuAiCatalog: raw.gpuAiCatalog as ParentOverviewResponse['gpuAiCatalog'] | undefined
    };
  },

  async updateCloudProvider(
    providerId: CloudProviderId,
    patch: CloudProviderUpdateRequest
  ): Promise<{ state: CloudProvidersState; provider: CloudProviderStatus }> {
    const raw = await requestJson<Record<string, unknown>>(
      `/api/v1/cloud/providers/${encodeURIComponent(providerId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(patch)
      }
    );
    const state = normalizeCloudProvidersState(raw);
    return {
      state,
      provider: (raw.provider as CloudProviderStatus | undefined) ?? state.providers[providerId]
    };
  },

  async updateCloudSettings(patch: {
    preferHomelabFirst?: boolean;
    autoTerminateMinutes?: number;
  }): Promise<{ state: CloudProvidersState }> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/cloud/settings', {
      method: 'PUT',
      body: JSON.stringify(patch)
    });
    return { state: normalizeCloudProvidersState(raw) };
  },

  async testCloudProvider(
    providerId: CloudProviderId
  ): Promise<CloudProviderTestResult & { state?: CloudProvidersState; provider?: CloudProviderStatus }> {
    const raw = await requestJson<Record<string, unknown>>(
      `/api/v1/cloud/providers/${encodeURIComponent(providerId)}/test`,
      { method: 'POST' }
    );
    const state = raw.state || raw.cloudProviders ? normalizeCloudProvidersState(raw) : undefined;
    return {
      providerId: (raw.providerId as CloudProviderId | undefined) ?? providerId,
      ok: Boolean(raw.ok),
      reachable: Boolean(raw.reachable ?? raw.ok),
      mode: raw.mode === 'live' ? 'live' : 'sandbox',
      latencyMs: typeof raw.latencyMs === 'number' ? raw.latencyMs : 0,
      message:
        typeof raw.message === 'string'
          ? raw.message
          : raw.ok
            ? 'Provider endpoint reachable.'
            : 'Provider test did not reach host.',
      details: raw.details as Record<string, string | number | boolean> | undefined,
      provider: (raw.provider as CloudProviderStatus | undefined) ?? state?.providers[providerId],
      state
    };
  },

  async fetchSessionLaunchPayload(sessionId: string): Promise<HarnessStreamLaunchPayload> {
    const raw = await requestJson<Record<string, unknown>>(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/launch-payload`
    );
    const payload = (raw.payload ?? raw) as unknown as HarnessStreamLaunchPayload;
    return payload;
  },

  // =========================================================================
  // v0.3 Household Branding API
  // =========================================================================
  async fetchBranding(): Promise<BrandingResponse> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/parent/branding');
    return normalizeBrandingResponse(raw);
  },

  async updateBranding(patch: UpdateBrandingPayload): Promise<BrandingResponse> {
    const raw = await requestJson<Record<string, unknown>>('/api/v1/parent/branding', {
      method: 'PUT',
      body: JSON.stringify(patch)
    });
    return normalizeBrandingResponse(raw);
  }
};
