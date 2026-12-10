import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActiveSession,
  ActivityLogEntry,
  HouseholdState,
  KidProfile,
  PairedDevice,
  PendingApproval
} from '@pepperai/shared';

function createDefaultHousehold(): HouseholdState {
  const now = new Date().toISOString();
  return {
    id: 'house-rivera',
    name: 'Rivera Family Console',
    pairingCode: 'PEP-482',
    monthlyBudgetCapUsd: 25.0,
    monthlySpendUsd: 3.42,
    llmProvider: process.env.PEPPER_LLM_PROVIDER || (process.env.GPUAI_API_KEY ? 'gpuai' : 'kid-safe-engine'),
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
        status: 'pending'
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
    ]
  };
}

export class HouseholdStore {
  private state: HouseholdState;
  private persistPath?: string;
  public liveCloudProvisioning = process.env.PEPPER_LIVE_CLOUD_PROVISION === 'true';

  constructor(persistPath?: string) {
    this.persistPath = persistPath;
    if (persistPath && fs.existsSync(persistPath)) {
      try {
        const raw = fs.readFileSync(persistPath, 'utf-8');
        this.state = JSON.parse(raw) as HouseholdState;
        return;
      } catch {
        // Fall through to clean default household
      }
    }
    this.state = createDefaultHousehold();
    this.save();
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
    return this.state;
  }

  getProfile(kidId: string): KidProfile | undefined {
    return this.state.profiles.find((p) => p.id === kidId);
  }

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
    return this.touchDevice(id, 'x86_64 • Network-Booted Thin Client', bootMode);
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
  }): PendingApproval {
    const existing = this.state.pendingApprovals.find(
      (a) => a.kidId === params.kidId && a.appId === params.appId && a.status === 'pending'
    );
    if (existing) return existing;

    const approval: PendingApproval = {
      id: `apr-${crypto.randomBytes(4).toString('hex')}`,
      ...params,
      createdAt: new Date().toISOString(),
      status: 'pending'
    };
    this.state.pendingApprovals.unshift(approval);
    this.addActivity({
      kidId: params.kidId,
      kidName: params.kidName,
      kind: 'approval-request',
      summary: `Requested parent approval for ${params.appTitle}`,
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
      summary: `Parent ${decision} ${approval.appTitle} for ${approval.kidName}`,
      computeTier: approval.computeTier
    });
    this.save();
    return approval;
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
