import type {
  ActiveSession,
  BootManifest,
  CatalogItem,
  HouseholdState,
  KidProfile,
  PairedDevice,
  PepperAskResponse,
  PinSymbol,
  ProviderConfigSummary,
  SafetyEvaluation
} from '@pepperai/shared';

const API_BASE = '';

export type CatalogItemWithPolicy = CatalogItem & { policy: SafetyEvaluation };

export interface DeviceHandshakeResponse {
  online: boolean;
  device: PairedDevice;
  household: {
    id: string;
    name: string;
    pairingCode: string;
    monthlyBudgetCapUsd: number;
    monthlySpendUsd: number;
  };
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
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init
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

export const pepperApi = {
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
  }): Promise<PepperAskResponse> {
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

  resolveApproval(approvalId: string, decision: 'approved' | 'denied') {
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

  addKidProfile(payload: {
    name: string;
    age: number;
    ageTier: 'explorer' | 'builder' | 'teen';
    avatarEmoji: string;
    pin: PinSymbol[];
  }) {
    return requestJson('/api/v1/parent/profiles', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  regeneratePairingCode(): Promise<{ pairingCode: string }> {
    return requestJson('/api/v1/parent/pairing-code', { method: 'POST' });
  }
};
