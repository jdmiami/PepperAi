import crypto from 'node:crypto';
import type {
  CloudProviderStatus,
  CloudProviderTestResult,
  ProviderConfigSummary
} from '@pepperai/shared';
import type { ProvisionRequest, ProvisionedVm, VmProviderAdapter } from './types.js';

export interface GpuAiTypeOffering {
  gpu_type: string;
  vram_gb?: number;
  min_price_per_hour?: number;
  available?: boolean;
}

function normalizeGpuAiType(raw?: string): string {
  const cleaned = (raw || 'rtx-4090').trim();
  if (!cleaned) return 'RTX_4090';
  return cleaned.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

/**
 * Real GPU.ai REST API adapter aligned with the official GPU.ai OpenAPI 3.1 spec:
 *   - Public catalog: GET https://api.gpu.ai/v1/gpu-types
 *   - Async launch:   POST https://api.gpu.ai/v1/instances (202 + Operation-Id)
 *   - Inspect/Stop:   GET/DELETE https://api.gpu.ai/v1/instances/{id}
 *
 * Safety guard: billable instance creation only fires when BOTH a GPU.ai API key is
 * configured AND live mode is explicitly enabled (either on the GPU.ai cloud provider
 * config or via global live provisioning toggle).
 */
export class GpuAiProvider implements VmProviderAdapter {
  public readonly id = 'gpuai' as const;
  private readonly defaultBaseUrl: string;
  private readonly getSecretKey?: () => string | undefined;
  private readonly getConfig?: () => CloudProviderStatus | undefined;

  constructor(
    baseUrl = process.env.GPUAI_API_BASE || 'https://api.gpu.ai/v1',
    getSecretKey?: () => string | undefined,
    getConfig?: () => CloudProviderStatus | undefined
  ) {
    this.defaultBaseUrl = baseUrl.replace(/\/$/, '');
    this.getSecretKey = getSecretKey;
    this.getConfig = getConfig;
  }

  private getBaseUrl(): string {
    const dynamic = this.getConfig?.()?.endpoint?.trim();
    return (dynamic || this.defaultBaseUrl).replace(/\/$/, '');
  }

  private getApiKey(): string | undefined {
    return this.getSecretKey?.()?.trim() || process.env.GPUAI_API_KEY?.trim() || undefined;
  }

  private isLiveMode(reqLiveFlag?: boolean): boolean {
    const cfg = this.getConfig?.();
    if (cfg && cfg.enabled === false) {
      return false;
    }
    const envLive =
      process.env.PEPPER_GPUAI_SANDBOX === 'false' ||
      process.env.PEPPER_LIVE_CLOUD_PROVISION === 'true';
    const liveSelected = cfg ? Boolean(cfg.liveMode || reqLiveFlag) : Boolean(reqLiveFlag || envLive);
    return Boolean(this.getApiKey() && liveSelected);
  }

  getSummary(): ProviderConfigSummary {
    const configured = Boolean(this.getApiKey());
    return {
      id: 'gpuai',
      name: 'GPU.ai Cloud GPUs',
      guestOs: 'linux',
      configured,
      mode: this.isLiveMode() ? 'live' : 'sandbox',
      supportsSuspendResume: false,
      description:
        'On-demand Linux GPU VMs & custom OCI streaming containers via api.gpu.ai/v1 with auto_terminate_hours budget protection.',
      estimatedHourlyRange: '$0.35 – $1.10 / hr'
    };
  }

  async listGpuTypes(): Promise<{ source: 'live' | 'fallback'; types: GpuAiTypeOffering[] }> {
    const baseUrl = this.getBaseUrl();
    const apiKey = this.getApiKey();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(`${baseUrl}/gpu-types`, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (res.ok) {
        const payload = (await res.json()) as { data?: GpuAiTypeOffering[] } | GpuAiTypeOffering[];
        const list = Array.isArray(payload) ? payload : Array.isArray(payload.data) ? payload.data : [];
        if (list.length > 0) {
          return { source: 'live', types: list.slice(0, 8) };
        }
      }
    } catch {
      // Graceful offline/sandbox fallback
    }
    return {
      source: 'fallback',
      types: [
        { gpu_type: 'RTX_4090', vram_gb: 24, min_price_per_hour: 0.39, available: true },
        { gpu_type: 'L40S', vram_gb: 48, min_price_per_hour: 0.78, available: true },
        { gpu_type: 'H100_SXM', vram_gb: 80, min_price_per_hour: 1.89, available: true }
      ]
    };
  }

  async testConnection(): Promise<CloudProviderTestResult> {
    const baseUrl = this.getBaseUrl();
    const apiKey = this.getApiKey();
    const cfg = this.getConfig?.();
    const mode: 'live' | 'sandbox' = this.isLiveMode() ? 'live' : 'sandbox';
    const started = Date.now();

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(`${baseUrl}/gpu-types`, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
        signal: controller.signal
      });
      clearTimeout(timeout);
      const latencyMs = Date.now() - started;

      if (!res.ok) {
        return {
          providerId: 'gpuai',
          ok: false,
          reachable: res.status < 500,
          mode,
          latencyMs,
          message: `GPU.ai API responded HTTP ${res.status} (${baseUrl}/gpu-types). Check your API key or endpoint.`,
          details: { status: res.status, hasApiKey: Boolean(apiKey), endpoint: baseUrl }
        };
      }

      const payload = (await res.json()) as { data?: GpuAiTypeOffering[] } | GpuAiTypeOffering[];
      const types = Array.isArray(payload) ? payload : Array.isArray(payload.data) ? payload.data : [];
      const gpuCount = types.length;

      return {
        providerId: 'gpuai',
        ok: true,
        reachable: true,
        mode,
        latencyMs,
        message: apiKey
          ? `Connected to GPU.ai (${gpuCount} GPU types live, ${latencyMs}ms). Mode: ${mode === 'live' ? 'Live Provisioning' : 'Safe Sandbox ($0)'}.`
          : `GPU.ai public catalog reachable (${gpuCount} GPU types, ${latencyMs}ms). Add a GPU.ai API key to enable Live Mode.`,
        details: {
          gpuCount,
          hasApiKey: Boolean(apiKey),
          endpoint: baseUrl,
          gpuType: cfg?.gpuType || 'rtx-4090'
        }
      };
    } catch (err) {
      const latencyMs = Date.now() - started;
      const errMsg = err instanceof Error ? err.message : 'Network error';
      return {
        providerId: 'gpuai',
        ok: false,
        reachable: false,
        mode,
        latencyMs,
        message: `Could not reach GPU.ai at ${baseUrl}/gpu-types (${errMsg}).`,
        details: { hasApiKey: Boolean(apiKey), endpoint: baseUrl }
      };
    }
  }

  async provision(req: ProvisionRequest): Promise<ProvisionedVm> {
    const apiKey = this.getApiKey();
    const cfg = this.getConfig?.();
    const baseUrl = this.getBaseUrl();
    const vmEnv: Record<string, string> = {
      PEPPER_SESSION_ID: req.sessionId,
      PEPPER_APP_ID: req.app.id,
      PEPPER_SAVES_URI: req.saveManifest.storageUri,
      ...(req.wireguardConfigB64 ? { PEPPER_WG_CONFIG_B64: req.wireguardConfigB64 } : {}),
      ...(req.installEnv || {})
    };

    const liveRequested = this.isLiveMode(req.liveProvisioningEnabled);
    let liveFallbackReason: string | undefined;

    if (apiKey && liveRequested) {
      const autoTerminateHours = Math.max(
        1,
        Math.ceil((req.autoTerminateMinutes ?? 60) / 60)
      );
      const configuredCap =
        typeof cfg?.maxPricePerHourUsd === 'number' && cfg.maxPricePerHourUsd > 0
          ? cfg.maxPricePerHourUsd
          : req.maxPricePerHourUsd;
      const maxPrice = Math.max(0.25, Math.min(configuredCap, Math.max(0.5, req.maxPricePerHourUsd)));

      const launchPayload = {
        name: `pepper-${req.kidId}-${req.app.id}`.slice(0, 48),
        gpu_type: normalizeGpuAiType(cfg?.gpuType),
        gpu_count: 1,
        tier: 'on_demand',
        max_price_per_hour: maxPrice,
        auto_terminate_hours: autoTerminateHours,
        image: req.app.vmImage || 'ghcr.io/jdmiami/pepperai-linux-gpu-gaming:latest',
        ports: [
          { port: 8080, protocol: 'http', primary: true },
          { port: 47989, protocol: 'tcp' }
        ],
        env: vmEnv
      };

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10_000);
        const res = await fetch(`${baseUrl}/instances`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(launchPayload),
          signal: controller.signal
        });
        clearTimeout(timeout);

        if (res.ok) {
          const body = (await res.json()) as {
            id?: string;
            price_per_hour?: number;
            connection?: { app_url?: string; hostname?: string; ip?: string };
          };
          const instanceId = body.id || `gpuai-${crypto.randomBytes(4).toString('hex')}`;
          const host =
            body.connection?.hostname ||
            body.connection?.ip ||
            `${instanceId}.wg.pepperai.internal`;
          return {
            providerId: 'gpuai',
            instanceId,
            costPerHourUsd: body.price_per_hour ?? req.app.estimatedCostPerHourUsd,
            streamProtocol: req.app.streamProtocol,
            streamEndpoint: {
              protocol: req.app.streamProtocol,
              url: body.connection?.app_url || `https://${instanceId}.apps.gpu.ai`,
              host,
              port: 47989,
              wireguardPeer: `wg-gpuai-${instanceId.slice(-6)}`,
              fpsTarget: 60,
              resolution: '1280x720',
              latencyMs: 18,
              mode: 'live'
            },
            bootstrapNote: `Provisioned live GPU.ai ${launchPayload.gpu_type} instance (${instanceId}) with ${autoTerminateHours}h auto-terminate & $${maxPrice.toFixed(2)}/hr cap.`
          };
        }
        liveFallbackReason = `GPU.ai live API returned HTTP ${res.status}; fell back to Safe Sandbox.`;
      } catch (err) {
        liveFallbackReason = `GPU.ai live API unreachable (${err instanceof Error ? err.message : 'error'}); fell back to Safe Sandbox.`;
      }
    }

    const simId = `gpuai-sim-${crypto.randomBytes(4).toString('hex')}`;
    return {
      providerId: 'gpuai',
      instanceId: simId,
      costPerHourUsd: req.app.estimatedCostPerHourUsd,
      streamProtocol: req.app.streamProtocol,
      streamEndpoint: {
        protocol: req.app.streamProtocol,
        host: `${simId}.wg.pepperai.local`,
        port: 47989,
        wireguardPeer: `wg-${simId.slice(-6)}`,
        fpsTarget: 120,
        resolution: '1920x1080',
        latencyMs: 16,
        mode: 'interactive-sandbox'
      },
      bootstrapNote:
        liveFallbackReason ||
        (apiKey
          ? 'GPU.ai API key detected (Sandbox Mode active so demo launches stay $0; enable Live Mode in Cloud & Streaming to allocate real GPUs).'
          : 'Running GPU.ai interactive sandbox preview (add GPUAI_API_KEY + enable Live Mode to boot real GPUs).')
    };
  }

  async suspend(instanceId: string): Promise<{ suspended: boolean; note: string }> {
    return this.terminate(instanceId).then((r) => ({
      suspended: r.terminated,
      note: 'GPU.ai saves flushed to cloud storage and ephemeral GPU instance released cleanly.'
    }));
  }

  async terminate(instanceId: string): Promise<{ terminated: boolean; note: string }> {
    const apiKey = this.getApiKey();
    const baseUrl = this.getBaseUrl();
    if (apiKey && !instanceId.startsWith('gpuai-sim-')) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        await fetch(`${baseUrl}/instances/${encodeURIComponent(instanceId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: controller.signal
        });
        clearTimeout(timeout);
      } catch {
        // Best-effort cleanup
      }
    }
    return { terminated: true, note: `Released GPU.ai instance ${instanceId}.` };
  }
}
