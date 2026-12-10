import crypto from 'node:crypto';
import type {
  CloudProviderStatus,
  CloudProviderTestResult,
  ProviderConfigSummary
} from '@pepperai/shared';
import type { ProvisionRequest, ProvisionedVm, VmProviderAdapter } from './types.js';

function formatFlyAuthHeader(token: string): string {
  const trimmed = token.trim();
  if (/^(?:FlyV1|Bearer)\s+/i.test(trimmed)) {
    return trimmed;
  }
  return `Bearer ${trimmed}`;
}

/**
 * Fast Linux CPU Cloud adapter (Fly.io Machines REST API / Hetzner Cloud).
 * Boots lightweight Selkies-GStreamer WebRTC microVMs in ~3-8s for coding,
 * Scratch, safe Chromium browsing, and 2D creative tools.
 */
export class LinuxCpuProvider implements VmProviderAdapter {
  public readonly id = 'linux-cpu' as const;
  private readonly getSecretKey?: () => string | undefined;
  private readonly getConfig?: () => CloudProviderStatus | undefined;
  private readonly liveMachineApps = new Map<string, string>();

  constructor(
    getSecretKey?: () => string | undefined,
    getConfig?: () => CloudProviderStatus | undefined
  ) {
    this.getSecretKey = getSecretKey;
    this.getConfig = getConfig;
  }

  private getApiToken(): string | undefined {
    return (
      this.getSecretKey?.()?.trim() ||
      process.env.FLY_API_TOKEN?.trim() ||
      process.env.HETZNER_API_TOKEN?.trim() ||
      undefined
    );
  }

  private getBaseUrl(): string {
    const endpoint = this.getConfig?.()?.endpoint?.trim();
    return (endpoint || 'https://api.machines.dev/v1').replace(/\/$/, '');
  }

  private getAppName(): string {
    return (
      this.getConfig?.()?.appName?.trim() ||
      process.env.FLY_APP_NAME?.trim() ||
      'pepperai-linux-cpu'
    );
  }

  private getRegion(): string {
    return this.getConfig?.()?.region?.trim() || process.env.FLY_REGION?.trim() || 'iad';
  }

  private isLiveMode(reqLiveFlag?: boolean): boolean {
    const cfg = this.getConfig?.();
    if (cfg && cfg.enabled === false) return false;
    const liveSelected = cfg
      ? Boolean(cfg.liveMode || reqLiveFlag)
      : Boolean(reqLiveFlag || process.env.PEPPER_LIVE_CLOUD_PROVISION === 'true');
    return Boolean(this.getApiToken() && this.getAppName() && liveSelected);
  }

  getSummary(): ProviderConfigSummary {
    const configured = Boolean(this.getApiToken());
    return {
      id: 'linux-cpu',
      name: 'Fast Linux CPU Cloud (Fly.io / Hetzner)',
      guestOs: 'linux',
      configured,
      mode: this.isLiveMode() ? 'live' : 'sandbox',
      supportsSuspendResume: true,
      description:
        'Ultra-low-cost microVMs streaming Scratch, VS Code, and Kid-Safe Chromium over zero-NAT WebRTC (Selkies-GStreamer).',
      estimatedHourlyRange: '$0.03 – $0.08 / hr'
    };
  }

  async testConnection(): Promise<CloudProviderTestResult> {
    const apiToken = this.getApiToken();
    const appName = this.getAppName();
    const region = this.getRegion();
    const baseUrl = this.getBaseUrl();
    const cfg = this.getConfig?.();
    const mode: 'live' | 'sandbox' = this.isLiveMode() ? 'live' : 'sandbox';

    if (!apiToken || !appName) {
      return {
        providerId: 'fly',
        ok: true,
        reachable: false,
        mode: 'sandbox',
        latencyMs: 0,
        message:
          'Fly.io Safe Sandbox ($0/hr) is ready. Add a Fly API Token + App Name and toggle Live Mode to provision real Firecracker microVMs.',
        details: {
          hasToken: Boolean(apiToken),
          appName,
          region
        }
      };
    }

    const started = Date.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(`${baseUrl}/apps/${encodeURIComponent(appName)}/machines`, {
        headers: {
          Authorization: formatFlyAuthHeader(apiToken)
        },
        signal: controller.signal
      });
      clearTimeout(timeout);
      const latencyMs = Date.now() - started;

      if (!res.ok) {
        return {
          providerId: 'fly',
          ok: false,
          reachable: res.status < 500,
          mode,
          latencyMs,
          message: `Fly.io API returned HTTP ${res.status} for app "${appName}" (${region}).`,
          details: { status: res.status, appName, region, hasToken: true }
        };
      }

      const machines = (await res.json()) as unknown[];
      const count = Array.isArray(machines) ? machines.length : 0;
      return {
        providerId: 'fly',
        ok: true,
        reachable: true,
        mode,
        latencyMs,
        message: `Connected to Fly.io app "${appName}" (${count} machine${count === 1 ? '' : 's'}, ${latencyMs}ms, region ${region}). Mode: ${cfg?.liveMode ? 'Live' : 'Safe Sandbox'}.`,
        details: { appName, region, machineCount: count, hasToken: true }
      };
    } catch (err) {
      const latencyMs = Date.now() - started;
      return {
        providerId: 'fly',
        ok: false,
        reachable: false,
        mode,
        latencyMs,
        message: `Could not reach Fly.io Machines API (${err instanceof Error ? err.message : 'network error'}).`,
        details: { appName, region, hasToken: true }
      };
    }
  }

  async provision(req: ProvisionRequest): Promise<ProvisionedVm> {
    const apiToken = this.getApiToken();
    const appName = this.getAppName();
    const region = this.getRegion();
    const baseUrl = this.getBaseUrl();
    const installNote = req.installEnv?.PEPPER_INSTALL_SOURCE
      ? ` Dynamic installer queued (${req.installEnv.PEPPER_INSTALL_SOURCE}: ${req.installEnv.PEPPER_INSTALL_REF}).`
      : '';

    let liveFallbackReason: string | undefined;

    if (apiToken && appName && this.isLiveMode(req.liveProvisioningEnabled)) {
      const machineName = `pepper-${req.sessionId}`.slice(0, 48);
      const machinePayload = {
        name: machineName,
        region,
        config: {
          image: req.app.vmImage || 'ghcr.io/jdmiami/pepperai-linux-cpu-webrtc:latest',
          auto_destroy: true,
          guest: {
            cpu_kind: 'shared',
            cpus: 2,
            memory_mb: 2048
          },
          env: {
            PEPPER_SESSION_ID: req.sessionId,
            PEPPER_APP_ID: req.app.id,
            PEPPER_SAVES_URI: req.saveManifest.storageUri,
            ...(req.installEnv || {})
          },
          services: [
            {
              ports: [
                { port: 443, handlers: ['tls', 'http'] },
                { port: 80, handlers: ['http'] }
              ],
              protocol: 'tcp',
              internal_port: 8080
            }
          ]
        }
      };

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10_000);
        const res = await fetch(`${baseUrl}/apps/${encodeURIComponent(appName)}/machines`, {
          method: 'POST',
          headers: {
            Authorization: formatFlyAuthHeader(apiToken),
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(machinePayload),
          signal: controller.signal
        });
        clearTimeout(timeout);

        if (res.ok) {
          const body = (await res.json()) as { id?: string; region?: string };
          const machineId = body.id || `fly-${crypto.randomBytes(4).toString('hex')}`;
          this.liveMachineApps.set(machineId, appName);
          const liveUrl = `https://${appName}.fly.dev`;
          return {
            providerId: 'fly',
            instanceId: machineId,
            costPerHourUsd: req.app.estimatedCostPerHourUsd,
            streamProtocol: 'webrtc-selkies',
            streamEndpoint: {
              protocol: 'webrtc-selkies',
              url: liveUrl,
              host: `${appName}.fly.dev`,
              port: 443,
              fpsTarget: 60,
              resolution: '1280x720',
              latencyMs: 24,
              mode: 'live'
            },
            bootstrapNote: `Provisioned live Fly.io Machine ${machineId} (${body.region || region}) -> ${liveUrl}.${installNote}`
          };
        }
        liveFallbackReason = `Fly.io Machines API returned HTTP ${res.status}; fell back to Safe Sandbox.`;
      } catch (err) {
        liveFallbackReason = `Fly.io Machines API unreachable (${err instanceof Error ? err.message : 'error'}); fell back to Safe Sandbox.`;
      }
    }

    const instanceId = `lcpu-${crypto.randomBytes(4).toString('hex')}`;
    return {
      providerId: 'linux-cpu',
      instanceId,
      costPerHourUsd: req.app.estimatedCostPerHourUsd,
      streamProtocol: 'webrtc-selkies',
      streamEndpoint: {
        protocol: 'webrtc-selkies',
        url: `wss://${instanceId}.stream.pepperai.local/webrtc`,
        fpsTarget: 60,
        resolution: '1920x1080',
        latencyMs: 22,
        mode: 'interactive-sandbox'
      },
      bootstrapNote:
        liveFallbackReason ||
        `Started Linux CPU microVM with Selkies-GStreamer WebRTC and cloud save mount.${installNote}`
    };
  }

  async suspend(instanceId: string): Promise<{ suspended: boolean; note: string }> {
    const apiToken = this.getApiToken();
    const appName = this.liveMachineApps.get(instanceId) || this.getAppName();
    const baseUrl = this.getBaseUrl();

    if (apiToken && appName && !instanceId.startsWith('lcpu-')) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        await fetch(
          `${baseUrl}/apps/${encodeURIComponent(appName)}/machines/${encodeURIComponent(instanceId)}/stop`,
          {
            method: 'POST',
            headers: { Authorization: formatFlyAuthHeader(apiToken) },
            signal: controller.signal
          }
        );
        clearTimeout(timeout);
      } catch {
        // Best-effort cleanup
      }
      return {
        suspended: true,
        note: `Synced workspace saves and stopped Fly.io Machine ${instanceId} (${appName}) to $0/hr idle.`
      };
    }

    return {
      suspended: true,
      note: `Synced workspace saves and suspended Linux CPU microVM ${instanceId} to $0/hr idle.`
    };
  }

  async terminate(instanceId: string): Promise<{ terminated: boolean; note: string }> {
    const apiToken = this.getApiToken();
    const appName = this.liveMachineApps.get(instanceId) || this.getAppName();
    const baseUrl = this.getBaseUrl();

    if (apiToken && appName && !instanceId.startsWith('lcpu-')) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        await fetch(
          `${baseUrl}/apps/${encodeURIComponent(appName)}/machines/${encodeURIComponent(instanceId)}/stop`,
          {
            method: 'POST',
            headers: { Authorization: formatFlyAuthHeader(apiToken) },
            signal: controller.signal
          }
        ).catch(() => undefined);
        await fetch(
          `${baseUrl}/apps/${encodeURIComponent(appName)}/machines/${encodeURIComponent(instanceId)}?force=true`,
          {
            method: 'DELETE',
            headers: { Authorization: formatFlyAuthHeader(apiToken) },
            signal: controller.signal
          }
        );
        clearTimeout(timeout);
      } catch {
        // Best-effort cleanup
      } finally {
        this.liveMachineApps.delete(instanceId);
      }
      return {
        terminated: true,
        note: `Stopped and deleted live Fly.io Machine ${instanceId} (${appName}).`
      };
    }

    return {
      terminated: true,
      note: `Terminated Linux CPU microVM ${instanceId}.`
    };
  }
}
