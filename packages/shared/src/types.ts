export type AgeTier = 'explorer' | 'builder' | 'teen' | 'parent';

export type ComputeTier =
  | 'tier0-local'
  | 'tier1-linux-cpu'
  | 'tier2-linux-gpu'
  | 'tier2-windows-gpu';

export type StreamProtocol = 'local-ram' | 'webrtc-selkies' | 'moonlight-wireguard';

export type PinSymbol = 'triangle' | 'circle' | 'square' | 'star';

export type PepperMood =
  | 'happy'
  | 'curious'
  | 'thinking'
  | 'downloading'
  | 'excited'
  | 'gentle-guard'
  | 'gaming';

export type AiProviderId =
  | 'gpuai'
  | 'chatgpt-account'
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'custom'
  | 'kid-safe-engine';

export interface AiProviderKeyStatus {
  configured: boolean;
  maskedKey?: string;
  model: string;
  baseUrl?: string;
  accountConnected?: boolean;
  accountEmail?: string;
  lastTestedAt?: string;
  lastTestOk?: boolean;
  lastTestMessage?: string;
}

export interface AiProvidersState {
  activeProvider: AiProviderId;
  providers: Record<AiProviderId, AiProviderKeyStatus>;
}

export interface AiProviderModelOption {
  id: string;
  label: string;
  note?: string;
}

export interface AiProviderMeta {
  id: AiProviderId;
  name: string;
  shortName: string;
  description: string;
  authMode: 'api-key' | 'web-subscription' | 'openai-compatible' | 'builtin';
  requiresApiKey: boolean;
  requiresBaseUrl?: boolean;
  defaultModel: string;
  defaultBaseUrl?: string;
  keyPrefixHint?: string;
  portalUrl?: string;
  portalLabel?: string;
  badgeLabel: string;
  accentColor: string;
  models: AiProviderModelOption[];
}

export type InstallSourceType =
  | 'github-repo'
  | 'steam'
  | 'flatpak'
  | 'apt'
  | 'winget'
  | 'web-app'
  | 'prism-minecraft';

export interface InstallRecipe {
  sourceType: InstallSourceType;
  sourceRef: string;
  repoUrl?: string;
  webUrl?: string;
  packageId?: string;
  steamAppId?: string;
  detectedStack?: string;
  installCommands: string[];
  launchCommand?: string;
  installedAt?: string;
  installedBy?: string;
}

export interface MiniBrowserBookmark {
  id: string;
  title: string;
  url: string;
  category: 'ai-login' | 'api-keys' | 'vault' | 'games' | 'custom';
  description: string;
  requiresExternalAuthWindow?: boolean;
  providerHint?: AiProviderId;
  isCustom?: boolean;
}

export type VaultEntryKind = 'portal-login' | 'api-key' | 'note';

export interface VaultCredentialEntry {
  id: string;
  label: string;
  kind: VaultEntryKind;
  portalUrl?: string;
  username?: string;
  providerId?: AiProviderId;
  maskedSecret?: string;
  hasSecret: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultUnlockedSecret {
  id: string;
  label: string;
  username?: string;
  secret: string;
}

export interface ThinClientModule {
  id: string;
  name: string;
  version: string;
  sizeMb: number;
  sha256: string;
  mountPath: string;
  description: string;
  requiredForTiers: ComputeTier[];
  downloadPath: string;
}

export interface BootManifest {
  version: string;
  channel: 'stable' | 'canary';
  generatedAt: string;
  controlPlaneUrl: string;
  stage0: {
    ipxeVersion: string;
    pepperSeedVersion: string;
    ipxeScriptUrl: string;
  };
  stage1: {
    kernelUrl: string;
    initramfsUrl: string;
    harnessSquashfsUrl: string;
    harnessSizeMb: number;
    harnessSha256: string;
    guiSquashfsUrl?: string;
    guiSizeMb?: number;
    guiSha256?: string;
  };
  modulesCatalogUrl: string;
}

export interface CatalogItem {
  id: string;
  title: string;
  tagline: string;
  category: 'play' | 'create' | 'learn' | 'explore';
  computeTier: ComputeTier;
  guestOs: 'none' | 'linux' | 'windows';
  streamProtocol: StreamProtocol;
  minAgeTier: AgeTier;
  requiresParentApproval: boolean;
  estimatedCostPerHourUsd: number;
  requiredModules: string[];
  accentColor: string;
  badgeLabel: string;
  controllerSupport: 'full' | 'partial' | 'voice-and-touch';
  localSandboxMode?: 'pixel-sketch' | 'math-rocket' | 'story-studio';
  vmImage?: string;
  warmupTopic: string;
  keywords: string[];
  isCustomInstalled?: boolean;
  webAppUrl?: string;
  installRecipe?: InstallRecipe;
  sourceType?: InstallSourceType;
}

export interface InstallCatalogRequest {
  storeAppId?: string;
  sourceType?: InstallSourceType;
  sourceRef?: string;
  title?: string;
  tagline?: string;
  category?: CatalogItem['category'];
  computeTier?: ComputeTier;
  minAgeTier?: AgeTier;
  launchCommand?: string;
  accentColor?: string;
  kidId?: string;
  isParentInitiated?: boolean;
}

export interface KidProfile {
  id: string;
  name: string;
  age: number;
  ageTier: AgeTier;
  avatarEmoji: string;
  avatarColor: string;
  pin: PinSymbol[];
  dailyLimitMinutes: number;
  usedMinutesToday: number;
  bedtimeHour: number; // 24h local time
  approvedAppIds: string[];
  blockedAppIds: string[];
  favoriteTheme: string;
}

export interface PairedDevice {
  id: string;
  name: string;
  bootMode: 'ipxe-ethernet' | 'pepper-seed-wifi' | 'qemu-dev' | 'kiosk-preview';
  hardwareSummary: string;
  online: boolean;
  lastSeenAt: string;
  pairedAt: string;
  deviceToken: string;
}

export interface PendingApproval {
  id: string;
  kidId: string;
  kidName: string;
  appId: string;
  appTitle: string;
  computeTier: ComputeTier;
  requestedReason: string;
  createdAt: string;
  status: 'pending' | 'approved' | 'denied';
  kind?: 'launch' | 'install';
  installRequest?: InstallCatalogRequest;
}

export interface ProviderConfigSummary {
  id: 'gpuai' | 'windows-gpu' | 'linux-cpu' | 'homelab';
  name: string;
  guestOs: 'linux' | 'windows' | 'hybrid';
  configured: boolean;
  mode: 'live' | 'sandbox';
  supportsSuspendResume: boolean;
  description: string;
  estimatedHourlyRange: string;
}

export interface WarmupQuestion {
  prompt: string;
  choices: string[];
  correctIndex: number;
  funFact: string;
}

export interface HydrationStep {
  id: string;
  label: string;
  kind: 'module' | 'saves' | 'vm' | 'stream';
  status: 'pending' | 'active' | 'done' | 'error';
  progressPct: number;
  detail: string;
}

export interface CloudSaveManifest {
  householdId: string;
  kidId: string;
  appId: string;
  storageUri: string;
  lastSyncedAt: string;
  sizeMb: number;
  syncStrategy: 'rclone-s3-delta' | 'local-memory';
}

export interface ActiveSession {
  id: string;
  householdId: string;
  kidId: string;
  kidName: string;
  appId: string;
  appTitle: string;
  computeTier: ComputeTier;
  guestOs: 'none' | 'linux' | 'windows';
  streamProtocol: StreamProtocol;
  providerId: 'local' | 'gpuai' | 'windows-gpu' | 'linux-cpu' | 'homelab';
  providerInstanceId: string;
  status: 'hydrating' | 'ready' | 'streaming' | 'suspending' | 'suspended' | 'ended';
  startedAt: string;
  readyAt?: string;
  endedAt?: string;
  costPerHourUsd: number;
  accruedCostUsd: number;
  requiredModules: ThinClientModule[];
  saveManifest: CloudSaveManifest;
  hydrationSteps: HydrationStep[];
  warmupQuestions: WarmupQuestion[];
  installRecipe?: InstallRecipe;
  webAppUrl?: string;
  streamEndpoint?: {
    protocol: StreamProtocol;
    url?: string;
    host?: string;
    port?: number;
    wireguardPeer?: string;
    fpsTarget: number;
    resolution: string;
    latencyMs: number;
    mode: 'live' | 'interactive-sandbox';
  };
}

export type VmSession = ActiveSession;

export interface SafetyEvaluation {
  allowed: boolean;
  reason?: string;
  kidFriendlyMessage?: string;
  requiresParentApproval?: boolean;
  flaggedCategory?:
    | 'unsafe-content'
    | 'unsafe-source'
    | 'age-tier'
    | 'parent-approval'
    | 'playtime-limit'
    | 'budget-cap'
    | 'bedtime';
}

export interface InstallResult {
  installed: boolean;
  status: 'installed' | 'pending-approval' | 'blocked';
  app?: CatalogItem;
  approvalRequest?: PendingApproval;
  safety: SafetyEvaluation;
  message: string;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  kidId: string;
  kidName: string;
  kind:
    | 'login'
    | 'pepper-chat'
    | 'launch'
    | 'safety-guard'
    | 'approval-request'
    | 'vm-lifecycle'
    | 'app-install'
    | 'ai-config'
    | 'vault';
  summary: string;
  computeTier?: ComputeTier;
  flagged?: boolean;
}

export interface HouseholdState {
  id: string;
  name: string;
  pairingCode: string;
  monthlyBudgetCapUsd: number;
  monthlySpendUsd: number;
  llmProvider: string;
  profiles: KidProfile[];
  devices: PairedDevice[];
  pendingApprovals: PendingApproval[];
  activeSessions: ActiveSession[];
  activityLog: ActivityLogEntry[];
  installedApps: CatalogItem[];
  aiProviders: AiProvidersState;
  miniBrowserBookmarks: MiniBrowserBookmark[];
  vaultConfigured: boolean;
}

export interface PepperAskResponse {
  reply: string;
  mood: PepperMood;
  safety: SafetyEvaluation;
  recommendedApp?: CatalogItem;
  session?: ActiveSession;
  approvalRequest?: PendingApproval;
  llmSource: AiProviderId;
  suggestedFollowUps: string[];
}
