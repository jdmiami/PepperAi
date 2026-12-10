import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  getModulesByIds,
  type ActiveSession,
  type CatalogItem,
  type CloudProviderId,
  type CloudProviderTestResult,
  type CloudSaveManifest,
  type HarnessStreamLaunchPayload,
  type HydrationStep,
  type KidProfile,
  type ProviderConfigSummary,
  type WarmupQuestion
} from '@pepperai/shared';
import type { HouseholdStore } from '../store.js';
import { createSessionWireGuardTunnel, type SessionWireGuardTunnel } from '../network/wireguard.js';
import { GpuAiProvider } from './gpuai.js';
import { HomelabProvider } from './homelab.js';
import { LinuxCpuProvider } from './linux-cpu.js';
import { WindowsGpuProvider } from './windows-gpu.js';
import type { VmProviderAdapter } from './types.js';

const WARMUP_BANK: Record<string, WarmupQuestion[]> = {
  minecraft: [
    {
      prompt: 'Which block do you get when flowing water hits lava source blocks?',
      choices: ['Obsidian', 'Sandstone', 'Emerald Ore'],
      correctIndex: 0,
      funFact: 'Obsidian takes 10 blocks to build a shiny Nether Portal!'
    },
    {
      prompt: 'What helps real volcanoes glow bright orange at night?',
      choices: ['Bioluminescent frogs', 'Super-hot melted rock (lava)', 'Glowing mushrooms'],
      correctIndex: 1,
      funFact: 'Lava can reach over 1,100°C—almost hot enough to melt copper!'
    }
  ],
  space: [
    {
      prompt: 'Which planet has giant icy rings you can spot through a small telescope?',
      choices: ['Mars', 'Saturn', 'Mercury'],
      correctIndex: 1,
      funFact: 'Saturn is so light for its size that it would float in a giant bathtub!'
    }
  ],
  coding: [
    {
      prompt: 'In coding, what do we call a set of steps that repeats over and over?',
      choices: ['A Loop', 'A Sandwich', 'A Pixel'],
      correctIndex: 0,
      funFact: 'Loops let game designers animate 60 frames every single second!'
    }
  ],
  art: [
    {
      prompt: 'Mix red and yellow paint together—which Pepper-bright color appears?',
      choices: ['Orange', 'Teal', 'Indigo'],
      correctIndex: 0,
      funFact: 'Warm colors like red and orange make characters pop off the screen!'
    }
  ],
  gaming: [
    {
      prompt: 'Why does PepperAi stream heavy 3D games from a Cloud GPU instead of your laptop?',
      choices: [
        'So even an old laptop can play at silky 120fps!',
        'Because laptops are allergic to pixels',
        'To make controllers heavier'
      ],
      correctIndex: 0,
      funFact: 'Moonlight + WireGuard sends your button presses to the cloud in milliseconds!'
    }
  ],
  science: [
    {
      prompt: 'Which dinosaur had three giant horns on its shield-shaped frill?',
      choices: ['Triceratops', 'Stegosaurus', 'Velociraptor'],
      correctIndex: 0,
      funFact: '"Triceratops" literally means "three-horned face" in Greek!'
    }
  ],
  stories: [
    {
      prompt: 'Every great adventure story starts with a hero, a quest, and what?',
      choices: ['A surprise twist!', 'A tax form', 'An empty page'],
      correctIndex: 0,
      funFact: 'Plot twists keep readers guessing what happens next!'
    }
  ]
};

export function buildInstallEnv(recipe?: CatalogItem['installRecipe']): Record<string, string> {
  if (!recipe || recipe.sourceType === 'web-app') return {};
  const env: Record<string, string> = {
    PEPPER_INSTALL_SOURCE: recipe.sourceType,
    PEPPER_INSTALL_REF: recipe.sourceRef
  };
  if (recipe.installCommands.length > 0) {
    env.PEPPER_INSTALL_CMD_B64 = Buffer.from(recipe.installCommands.join('\n'), 'utf-8').toString('base64');
  }
  return env;
}

const MOONLIGHT_DISALLOWED_TITLE_CHARS = /[;|$`()<>\\"'{}[\]!*?~\x00-\x1f\x7f]/g;

/**
 * Sanitizes a catalog app title so it always satisfies `pepper-harnessd`'s strict
 * `validate_app_title` allowlist (no shell metacharacters, no control chars,
 * no leading `-`, max 128 chars).
 */
export function sanitizeMoonlightAppTitle(raw: string): string {
  const cleaned = raw
    .replace(/&/g, ' and ')
    .replace(MOONLIGHT_DISALLOWED_TITLE_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^-+/, '')
    .trim()
    .slice(0, 128)
    .trim();
  return cleaned || 'Desktop';
}

export class VmBroker extends EventEmitter {
  public readonly gpuai: GpuAiProvider;
  public readonly windowsGpu: WindowsGpuProvider;
  public readonly linuxCpu: LinuxCpuProvider;
  public readonly homelab: HomelabProvider;
  private readonly timers = new Map<string, NodeJS.Timeout[]>();
  private readonly wireguardTunnels = new Map<string, SessionWireGuardTunnel>();
  private readonly sessionPins = new Map<string, string>();

  constructor(private readonly store: HouseholdStore) {
    super();
    this.gpuai = new GpuAiProvider(
      process.env.GPUAI_API_BASE || 'https://api.gpu.ai/v1',
      () => this.store.secrets.getCloudCredential('gpuai'),
      () => this.store.getCloudProvidersState().providers.gpuai
    );
    this.linuxCpu = new LinuxCpuProvider(
      () => this.store.secrets.getCloudCredential('fly'),
      () => this.store.getCloudProvidersState().providers.fly
    );
    this.homelab = new HomelabProvider(
      () => this.store.getCloudProvidersState().providers.homelab
    );
    this.windowsGpu = new WindowsGpuProvider(
      () => this.store.secrets.getCloudCredential('windows-gpu'),
      () => this.store.getCloudProvidersState().providers['windows-gpu']
    );
  }

  getWireGuardTunnel(sessionId: string): SessionWireGuardTunnel | undefined {
    return this.wireguardTunnels.get(sessionId);
  }

  getProviderSummaries(): ProviderConfigSummary[] {
    return [
      this.gpuai.getSummary(),
      this.windowsGpu.getSummary(),
      this.linuxCpu.getSummary(),
      this.homelab.getSummary()
    ];
  }

  async testCloudProvider(providerId: CloudProviderId): Promise<CloudProviderTestResult> {
    let result: CloudProviderTestResult;
    switch (providerId) {
      case 'gpuai':
        result = await this.gpuai.testConnection();
        break;
      case 'fly':
        result = await this.linuxCpu.testConnection();
        break;
      case 'homelab':
        result = await this.homelab.testConnection();
        break;
      case 'windows-gpu':
        result = await this.windowsGpu.testConnection();
        break;
    }
    this.store.recordCloudProviderTest(providerId, result);
    return result;
  }

  private selectAdapter(app: CatalogItem): VmProviderAdapter {
    if (app.computeTier === 'tier0-local') {
      return this.homelab;
    }

    const cloudState = this.store.getCloudProvidersState();
    if (cloudState.preferHomelabFirst && this.homelab.isLiveHostReady()) {
      return this.homelab;
    }

    switch (app.computeTier) {
      case 'tier1-linux-cpu':
        return this.linuxCpu;
      case 'tier2-linux-gpu':
        return this.gpuai;
      case 'tier2-windows-gpu':
        return this.windowsGpu;
    }
  }

  buildLaunchPayload(sessionId: string): HarnessStreamLaunchPayload | null {
    const session = this.store.getSession(sessionId);
    if (!session) return null;

    const wgTunnel = this.wireguardTunnels.get(sessionId);
    const wgConfigB64 =
      wgTunnel?.clientConfigBase64 || session.streamEndpoint?.wireguardConfigB64;

    const host =
      session.streamEndpoint?.host ||
      (wgTunnel ? wgTunnel.vmAddress.split('/')[0] : undefined) ||
      '127.0.0.1';
    const port =
      session.streamEndpoint?.port ??
      (session.streamProtocol === 'moonlight-wireguard' ? 47989 : 443);

    let sunshinePin: string | undefined;
    if (session.providerId === 'homelab') {
      sunshinePin =
        this.store.secrets.getCloudCredential('homelab') || this.sessionPins.get(sessionId);
    } else if (session.streamProtocol === 'moonlight-wireguard') {
      sunshinePin = session.streamEndpoint?.sunshinePin || this.sessionPins.get(sessionId);
    }

    const rawUrl = session.webAppUrl || session.streamEndpoint?.url;
    const liveStreamUrl =
      session.webAppUrl ||
      (session.streamEndpoint?.mode === 'live' && rawUrl && /^https?:\/\//i.test(rawUrl)
        ? rawUrl
        : undefined);

    return {
      sessionId: session.id,
      protocol: session.streamProtocol,
      host,
      port,
      appTitle: sanitizeMoonlightAppTitle(session.appTitle),
      ...(sunshinePin ? { sunshinePin } : {}),
      ...(wgConfigB64 ? { wgConfigB64 } : {}),
      codec: 'h264',
      fps: 60,
      resolution: '1280x720',
      bitrateKbps: 12000,
      hwaccel: 'vaapi',
      ...(liveStreamUrl ? { liveStreamUrl } : {})
    };
  }

  async startSession(profile: KidProfile, app: CatalogItem): Promise<ActiveSession> {
    const household = this.store.getState();
    const sessionId = `sess-${crypto.randomBytes(4).toString('hex')}`;
    const adapter = this.selectAdapter(app);

    let wgTunnel =
      app.streamProtocol === 'moonlight-wireguard'
        ? createSessionWireGuardTunnel(sessionId)
        : undefined;
    if (wgTunnel) {
      this.wireguardTunnels.set(sessionId, wgTunnel);
    }

    const requiredModules = getModulesByIds(app.requiredModules);
    const totalModMb = requiredModules.reduce((acc, m) => acc + m.sizeMb, 0);
    const saveManifest: CloudSaveManifest = {
      householdId: household.id,
      kidId: profile.id,
      appId: app.id,
      storageUri: `s3://${process.env.PEPPER_SAVES_S3_BUCKET || 'pepperai-saves'}/${household.id}/${profile.id}/${app.id}/`,
      lastSyncedAt: new Date().toISOString(),
      sizeMb: app.computeTier === 'tier0-local' ? 1.4 : 42.5,
      syncStrategy: app.computeTier === 'tier0-local' ? 'local-memory' : 'rclone-s3-delta'
    };

    const installEnv = buildInstallEnv(app.installRecipe);
    const provisioned = await adapter.provision({
      sessionId,
      householdId: household.id,
      kidId: profile.id,
      app,
      saveManifest,
      liveProvisioningEnabled: this.store.liveCloudProvisioning,
      maxPricePerHourUsd: Math.max(0.5, household.monthlyBudgetCapUsd - household.monthlySpendUsd),
      autoTerminateMinutes: household.cloudProviders.autoTerminateMinutes,
      wireguardConfigB64: wgTunnel?.vmConfigBase64,
      installEnv: Object.keys(installEnv).length > 0 ? installEnv : undefined
    });

    if (provisioned.streamProtocol === 'moonlight-wireguard' && !wgTunnel) {
      wgTunnel = createSessionWireGuardTunnel(sessionId);
      this.wireguardTunnels.set(sessionId, wgTunnel);
    }
    if (provisioned.streamProtocol === 'moonlight-wireguard') {
      const ephemeralPin = String(crypto.randomInt(1000, 10000));
      this.sessionPins.set(sessionId, ephemeralPin);
    }

    const vmDetail = app.installRecipe
      ? `${app.badgeLabel} • ${app.installRecipe.sourceType}:${app.installRecipe.sourceRef}`
      : app.badgeLabel;

    const hydrationSteps: HydrationStep[] = [
      {
        id: 'step-modules',
        label: `Transferring ${requiredModules.length} thin-client loading file${requiredModules.length === 1 ? '' : 's'} to RAM (${totalModMb.toFixed(1)} MB)`,
        kind: 'module',
        status: 'active',
        progressPct: 15,
        detail: requiredModules.map((m) => m.id).join(', ')
      },
      {
        id: 'step-saves',
        label: `Hydrating ${profile.name}'s cloud saves & creations`,
        kind: 'saves',
        status: 'pending',
        progressPct: 0,
        detail: saveManifest.storageUri
      },
      {
        id: 'step-vm',
        label:
          app.webAppUrl
            ? 'Preparing zero-cost Instant Web App viewport'
            : app.computeTier === 'tier0-local'
              ? 'Preparing zero-cost Local RAM Sandbox'
              : provisioned.providerId === 'homelab'
                ? 'Connecting to Home PC / Homelab LAN GPU ($0/hr)'
                : app.guestOs === 'windows'
                  ? 'Waking Windows 11 GPU Gaming VM (Sunshine + WireGuard)'
                  : app.computeTier === 'tier2-linux-gpu'
                    ? 'Allocating Linux GPU Node via GPU.ai (Vulkan + Moonlight)'
                    : 'Booting Fast Linux CPU MicroVM (Selkies WebRTC)',
        kind: 'vm',
        status: 'pending',
        progressPct: 0,
        detail: vmDetail
      },
      {
        id: 'step-stream',
        label:
          app.webAppUrl
            ? 'Opening sandboxed Web App canvas'
            : provisioned.streamProtocol === 'local-ram'
              ? 'Mounting Tier 0 Console Canvas'
              : provisioned.streamProtocol === 'moonlight-wireguard'
                ? 'Handshaking Moonlight H.264 VA-API + WireGuard tunnel'
                : 'Connecting hardware-decoded WebRTC stream',
        kind: 'stream',
        status: 'pending',
        progressPct: 0,
        detail: wgTunnel
          ? `wg ${wgTunnel.clientAddress} <-> ${wgTunnel.vmAddress}`
          : provisioned.streamEndpoint.url || app.webAppUrl || provisioned.streamProtocol
      }
    ];

    const session: ActiveSession = {
      id: sessionId,
      householdId: household.id,
      kidId: profile.id,
      kidName: profile.name,
      appId: app.id,
      appTitle: app.title,
      computeTier: app.computeTier,
      guestOs: app.guestOs,
      streamProtocol: provisioned.streamProtocol,
      providerId: provisioned.providerId,
      providerInstanceId: provisioned.instanceId,
      status: 'hydrating',
      startedAt: new Date().toISOString(),
      costPerHourUsd: provisioned.costPerHourUsd,
      accruedCostUsd: 0,
      requiredModules,
      saveManifest,
      hydrationSteps,
      warmupQuestions: WARMUP_BANK[app.warmupTopic] || WARMUP_BANK.gaming,
      installRecipe: app.installRecipe,
      webAppUrl: app.webAppUrl,
      streamEndpoint: provisioned.streamEndpoint
    };

    this.store.upsertSession(session);
    this.store.addActivity({
      kidId: profile.id,
      kidName: profile.name,
      kind: 'launch',
      summary: `Launched ${app.title} (${app.badgeLabel}) — ${provisioned.bootstrapNote}`,
      computeTier: app.computeTier
    });

    this.runProgressiveHydration(sessionId);
    return session;
  }

  private runProgressiveHydration(sessionId: string): void {
    const isLocal = this.store.getSession(sessionId)?.computeTier === 'tier0-local';
    const pace = isLocal ? 380 : 850;
    const handles: NodeJS.Timeout[] = [];

    const schedule = (ms: number, fn: () => void) => {
      const t = setTimeout(() => {
        const s = this.store.getSession(sessionId);
        if (!s || s.status === 'ended' || s.status === 'suspended') return;
        fn();
        this.store.upsertSession(s);
        this.emit(`session:${sessionId}`, s);
      }, ms);
      t.unref();
      handles.push(t);
    };

    schedule(pace, () => {
      const s = this.store.getSession(sessionId)!;
      s.hydrationSteps[0].progressPct = 100;
      s.hydrationSteps[0].status = 'done';
      s.hydrationSteps[1].status = 'active';
      s.hydrationSteps[1].progressPct = 45;
    });

    schedule(pace * 2, () => {
      const s = this.store.getSession(sessionId)!;
      s.hydrationSteps[1].progressPct = 100;
      s.hydrationSteps[1].status = 'done';
      s.hydrationSteps[2].status = 'active';
      s.hydrationSteps[2].progressPct = 55;
    });

    schedule(pace * 3, () => {
      const s = this.store.getSession(sessionId)!;
      s.hydrationSteps[2].progressPct = 100;
      s.hydrationSteps[2].status = 'done';
      s.hydrationSteps[3].status = 'active';
      s.hydrationSteps[3].progressPct = 70;
    });

    schedule(pace * 4, () => {
      const s = this.store.getSession(sessionId)!;
      s.hydrationSteps[3].progressPct = 100;
      s.hydrationSteps[3].status = 'done';
      s.status = 'streaming';
      s.readyAt = new Date().toISOString();
    });

    // Live per-minute cost metering + parental cap auto-suspend guard
    const meter = setInterval(() => {
      const s = this.store.getSession(sessionId);
      if (!s || (s.status !== 'streaming' && s.status !== 'ready')) {
        clearInterval(meter);
        return;
      }
      const perTickUsd = s.costPerHourUsd / 360; // every 10s
      if (perTickUsd > 0) {
        s.accruedCostUsd = Number((s.accruedCostUsd + perTickUsd).toFixed(4));
        this.store.accrueSpend(perTickUsd);
      }
      const household = this.store.getState();
      if (s.costPerHourUsd > 0 && household.monthlySpendUsd >= household.monthlyBudgetCapUsd) {
        void this.endSession(sessionId, 'suspended', 'Auto-suspended: monthly parental GPU budget cap reached.');
        clearInterval(meter);
      } else {
        this.store.upsertSession(s);
        this.emit(`session:${sessionId}`, s);
      }
    }, 10_000);
    meter.unref();
    handles.push(meter);

    this.timers.set(sessionId, handles);
  }

  async endSession(
    sessionId: string,
    mode: 'suspended' | 'ended' = 'suspended',
    reason?: string
  ): Promise<ActiveSession | null> {
    const session = this.store.getSession(sessionId);
    if (!session) return null;

    const handles = this.timers.get(sessionId) || [];
    for (const h of handles) {
      clearTimeout(h);
      clearInterval(h);
    }
    this.timers.delete(sessionId);

    const adapterMap: Record<string, VmProviderAdapter> = {
      gpuai: this.gpuai,
      fly: this.linuxCpu,
      'windows-gpu': this.windowsGpu,
      'linux-cpu': this.linuxCpu,
      homelab: this.homelab,
      local: this.homelab
    };
    const adapter = adapterMap[session.providerId] || this.homelab;
    const result =
      mode === 'suspended'
        ? await adapter.suspend(session.providerInstanceId)
        : await adapter.terminate(session.providerInstanceId);

    session.status = mode;
    session.endedAt = new Date().toISOString();
    session.saveManifest.lastSyncedAt = session.endedAt;
    this.store.upsertSession(session);
    this.store.addActivity({
      kidId: session.kidId,
      kidName: session.kidName,
      kind: 'vm-lifecycle',
      summary: reason || `${session.appTitle} ${mode}: ${'note' in result ? result.note : 'done'}`,
      computeTier: session.computeTier
    });
    this.emit(`session:${sessionId}`, session);
    return session;
  }
}
