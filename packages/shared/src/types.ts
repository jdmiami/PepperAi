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

export interface SafetyEvaluation {
  allowed: boolean;
  reason?: string;
  kidFriendlyMessage?: string;
  requiresParentApproval?: boolean;
  flaggedCategory?: 'unsafe-content' | 'age-tier' | 'parent-approval' | 'playtime-limit' | 'budget-cap' | 'bedtime';
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  kidId: string;
  kidName: string;
  kind: 'login' | 'pepper-chat' | 'launch' | 'safety-guard' | 'approval-request' | 'vm-lifecycle';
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
}

export interface PepperAskResponse {
  reply: string;
  mood: PepperMood;
  safety: SafetyEvaluation;
  recommendedApp?: CatalogItem;
  session?: ActiveSession;
  approvalRequest?: PendingApproval;
  llmSource: 'gpuai' | 'openai' | 'gemini' | 'anthropic' | 'kid-safe-engine';
  suggestedFollowUps: string[];
}
