import type {
  CatalogItem,
  CloudProviderTestResult,
  CloudSaveManifest,
  ProviderConfigSummary,
  StreamProtocol
} from '@pepperai/shared';

export interface ProvisionRequest {
  sessionId: string;
  householdId: string;
  kidId: string;
  app: CatalogItem;
  saveManifest: CloudSaveManifest;
  liveProvisioningEnabled: boolean;
  maxPricePerHourUsd: number;
  autoTerminateMinutes?: number;
  wireguardConfigB64?: string;
  installEnv?: Record<string, string>;
}

export interface ProvisionedVm {
  providerId: 'local' | 'gpuai' | 'fly' | 'windows-gpu' | 'linux-cpu' | 'homelab';
  instanceId: string;
  costPerHourUsd: number;
  streamProtocol: StreamProtocol;
  streamEndpoint: {
    protocol: StreamProtocol;
    url?: string;
    host?: string;
    port?: number;
    wireguardPeer?: string;
    wireguardConfigB64?: string;
    sunshinePin?: string;
    fpsTarget: number;
    resolution: string;
    latencyMs: number;
    mode: 'live' | 'interactive-sandbox';
  };
  bootstrapNote: string;
}

export interface VmProviderAdapter {
  id: 'gpuai' | 'fly' | 'windows-gpu' | 'linux-cpu' | 'homelab';
  getSummary(): ProviderConfigSummary;
  testConnection(): Promise<CloudProviderTestResult>;
  provision(req: ProvisionRequest): Promise<ProvisionedVm>;
  suspend(instanceId: string): Promise<{ suspended: boolean; note: string }>;
  terminate(instanceId: string): Promise<{ terminated: boolean; note: string }>;
}
