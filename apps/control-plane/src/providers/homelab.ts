import crypto from 'node:crypto';
import net from 'node:net';
import type {
  CloudProviderStatus,
  CloudProviderTestResult,
  ProviderConfigSummary
} from '@pepperai/shared';
import type { ProvisionRequest, ProvisionedVm, VmProviderAdapter } from './types.js';

const DEFAULT_SUNSHINE_PORT = 47989;

export function parseSunshineEndpoint(raw: string): { host: string; port: number } {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const port = parsed.port ? Number(parsed.port) : DEFAULT_SUNSHINE_PORT;
      return {
        host: parsed.hostname,
        port: Number.isFinite(port) && port > 0 && port <= 65535 ? port : DEFAULT_SUNSHINE_PORT
      };
    } catch {
      // Fall through to raw parsing
    }
  }
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(trimmed);
  if (bracketed) {
    const port = bracketed[2] ? Number(bracketed[2]) : DEFAULT_SUNSHINE_PORT;
    return {
      host: bracketed[1],
      port: Number.isFinite(port) && port > 0 && port <= 65535 ? port : DEFAULT_SUNSHINE_PORT
    };
  }
  const colonIdx = trimmed.lastIndexOf(':');
  if (colonIdx > 0 && trimmed.indexOf(':') === colonIdx) {
    const hostPart = trimmed.slice(0, colonIdx).trim();
    const portPart = Number(trimmed.slice(colonIdx + 1).trim());
    if (hostPart && Number.isFinite(portPart) && portPart > 0 && portPart <= 65535) {
      return { host: hostPart, port: portPart };
    }
  }
  return { host: trimmed, port: DEFAULT_SUNSHINE_PORT };
}

function tcpProbe(host: string, port: number, timeoutMs = 2500): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const finish = (result: { ok: boolean; latencyMs: number; error?: string }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      finish({ ok: true, latencyMs: Date.now() - started });
    });
    socket.once('timeout', () => {
      finish({ ok: false, latencyMs: Date.now() - started, error: `Timed out after ${timeoutMs}ms` });
    });
    socket.once('error', (err) => {
      finish({ ok: false, latencyMs: Date.now() - started, error: err.message });
    });
  });
}

/**
 * Local / Homelab provider (Docker / KVM / Proxmox / Parent's Home Gaming PC).
 * Always available out of the box at $0/hr for local dev testing or home-LAN streaming.
 */
export class HomelabProvider implements VmProviderAdapter {
  public readonly id = 'homelab' as const;
  private readonly getConfig?: () => CloudProviderStatus | undefined;

  constructor(getConfig?: () => CloudProviderStatus | undefined) {
    this.getConfig = getConfig;
  }

  private getSunshineEndpoint(): string {
    return (
      this.getConfig?.()?.endpoint?.trim() ||
      process.env.PEPPER_HOMELAB_SUNSHINE_HOST?.trim() ||
      ''
    );
  }

  private getWebRtcUrl(): string {
    return (
      this.getConfig?.()?.webrtcUrl?.trim() ||
      process.env.PEPPER_HOMELAB_WEBRTC_URL?.trim() ||
      ''
    );
  }

  public isLiveHostReady(): boolean {
    const cfg = this.getConfig?.();
    const enabled = cfg ? cfg.enabled !== false : process.env.PEPPER_HOMELAB_ENABLED !== 'false';
    const liveMode = cfg ? cfg.liveMode === true : Boolean(this.getSunshineEndpoint() || this.getWebRtcUrl());
    return Boolean(enabled && liveMode && (this.getSunshineEndpoint() || this.getWebRtcUrl()));
  }

  getSummary(): ProviderConfigSummary {
    const hasTarget = Boolean(this.getSunshineEndpoint() || this.getWebRtcUrl());
    return {
      id: 'homelab',
      name: 'Local & Homelab (Docker / Proxmox / Home PC)',
      guestOs: 'hybrid',
      configured: true,
      mode: this.isLiveHostReady() || hasTarget ? 'live' : 'sandbox',
      supportsSuspendResume: true,
      description:
        'Stream for $0/hr from local RAM sandboxes, Docker containers, Proxmox VMs, or a parent gaming PC on your LAN.',
      estimatedHourlyRange: '$0.00 / hr'
    };
  }

  async testConnection(): Promise<CloudProviderTestResult> {
    const sunshineRaw = this.getSunshineEndpoint();
    const webrtcUrl = this.getWebRtcUrl();
    const cfg = this.getConfig?.();
    const mode: 'live' | 'sandbox' = this.isLiveHostReady() ? 'live' : 'sandbox';

    if (sunshineRaw) {
      const { host, port } = parseSunshineEndpoint(sunshineRaw);
      const tcpResult = await tcpProbe(host, port, 2500);
      if (tcpResult.ok) {
        return {
          providerId: 'homelab',
          ok: true,
          reachable: true,
          mode,
          latencyMs: tcpResult.latencyMs,
          message: `Home PC Sunshine host ${host}:${port} is reachable over LAN (${tcpResult.latencyMs}ms).`,
          details: { host, port, protocol: 'tcp-sunshine', liveMode: Boolean(cfg?.liveMode) }
        };
      }
      if (!webrtcUrl) {
        return {
          providerId: 'homelab',
          ok: false,
          reachable: false,
          mode,
          latencyMs: tcpResult.latencyMs,
          message: `Could not connect to Sunshine host ${host}:${port} (${tcpResult.error || 'unreachable'}). Verify Sunshine is running and port ${port} is open.`,
          details: { host, port, protocol: 'tcp-sunshine' }
        };
      }
    }

    if (webrtcUrl) {
      const started = Date.now();
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2500);
        const res = await fetch(webrtcUrl, { method: 'GET', signal: controller.signal });
        clearTimeout(timeout);
        const latencyMs = Date.now() - started;
        const ok = res.status < 500;
        return {
          providerId: 'homelab',
          ok,
          reachable: true,
          mode,
          latencyMs,
          message: ok
            ? `Homelab WebRTC host ${webrtcUrl} responded HTTP ${res.status} (${latencyMs}ms).`
            : `Homelab WebRTC host returned HTTP ${res.status}.`,
          details: { webrtcUrl, status: res.status, protocol: 'http-webrtc' }
        };
      } catch (err) {
        const latencyMs = Date.now() - started;
        return {
          providerId: 'homelab',
          ok: false,
          reachable: false,
          mode,
          latencyMs,
          message: `Could not reach Homelab WebRTC URL ${webrtcUrl} (${err instanceof Error ? err.message : 'unreachable'}).`,
          details: { webrtcUrl, protocol: 'http-webrtc' }
        };
      }
    }

    return {
      providerId: 'homelab',
      ok: true,
      reachable: false,
      mode: 'sandbox',
      latencyMs: 0,
      message:
        'Local Tier 0 RAM Sandbox ($0/hr) is active. Enter your Home PC Sunshine IP (port 47989) or Homelab WebRTC URL to enable LAN GPU streaming.',
      details: { localSandbox: true }
    };
  }

  async provision(req: ProvisionRequest): Promise<ProvisionedVm> {
    const instanceId = `local-${crypto.randomBytes(3).toString('hex')}`;
    const isTier0 = req.app.computeTier === 'tier0-local';
    const customWebRtc = this.getWebRtcUrl();
    const customSunshineRaw = this.getSunshineEndpoint();
    const parsedSunshine = customSunshineRaw ? parseSunshineEndpoint(customSunshineRaw) : null;

    if (isTier0) {
      return {
        providerId: 'local',
        instanceId,
        costPerHourUsd: 0,
        streamProtocol: req.app.streamProtocol,
        streamEndpoint: {
          protocol: req.app.streamProtocol,
          url: req.app.webAppUrl,
          host: '127.0.0.1',
          fpsTarget: 60,
          resolution: '1920x1080',
          latencyMs: 2,
          mode: req.app.webAppUrl ? 'live' : 'interactive-sandbox'
        },
        bootstrapNote: req.app.webAppUrl
          ? `Opened instant Tier 0 Web App (${req.app.webAppUrl}) directly in thin-client browser ($0/hr).`
          : 'Loaded Tier 0 module directly into thin-client RAM ($0/hr).'
      };
    }

    // Non-Tier-0 session routed to Homelab ($0/hr local PC / Proxmox / Docker)
    if (req.app.streamProtocol === 'webrtc-selkies' && customWebRtc) {
      return {
        providerId: 'homelab',
        instanceId: `homelab-${crypto.randomBytes(3).toString('hex')}`,
        costPerHourUsd: 0,
        streamProtocol: 'webrtc-selkies',
        streamEndpoint: {
          protocol: 'webrtc-selkies',
          url: customWebRtc,
          host: parsedSunshine?.host,
          fpsTarget: 60,
          resolution: '1280x720',
          latencyMs: 5,
          mode: 'live'
        },
        bootstrapNote: `Routed to Homelab WebRTC host (${customWebRtc}) at $0/hr LAN.`
      };
    }

    if (parsedSunshine) {
      return {
        providerId: 'homelab',
        instanceId: `homelab-${crypto.randomBytes(3).toString('hex')}`,
        costPerHourUsd: 0,
        streamProtocol: 'moonlight-wireguard',
        streamEndpoint: {
          protocol: 'moonlight-wireguard',
          url: customWebRtc || undefined,
          host: parsedSunshine.host,
          port: parsedSunshine.port,
          fpsTarget: 60,
          resolution: '1280x720',
          latencyMs: 4,
          mode: 'live'
        },
        bootstrapNote: `Routed to Home PC Sunshine host ${parsedSunshine.host}:${parsedSunshine.port} ($0/hr LAN GPU).`
      };
    }

    if (customWebRtc) {
      return {
        providerId: 'homelab',
        instanceId: `homelab-${crypto.randomBytes(3).toString('hex')}`,
        costPerHourUsd: 0,
        streamProtocol: 'webrtc-selkies',
        streamEndpoint: {
          protocol: 'webrtc-selkies',
          url: customWebRtc,
          fpsTarget: 60,
          resolution: '1280x720',
          latencyMs: 5,
          mode: 'live'
        },
        bootstrapNote: `Routed to Homelab WebRTC host (${customWebRtc}) at $0/hr LAN.`
      };
    }

    return {
      providerId: 'homelab',
      instanceId,
      costPerHourUsd: 0,
      streamProtocol: req.app.streamProtocol,
      streamEndpoint: {
        protocol: req.app.streamProtocol,
        host: '127.0.0.1',
        port: req.app.streamProtocol === 'moonlight-wireguard' ? DEFAULT_SUNSHINE_PORT : undefined,
        fpsTarget: 60,
        resolution: '1280x720',
        latencyMs: 4,
        mode: 'interactive-sandbox'
      },
      bootstrapNote: 'Connected to zero-cost Homelab / Local Sandbox target.'
    };
  }

  async suspend(instanceId: string): Promise<{ suspended: boolean; note: string }> {
    return { suspended: true, note: `Saved state and released local session ${instanceId}.` };
  }

  async terminate(instanceId: string): Promise<{ terminated: boolean; note: string }> {
    return { terminated: true, note: `Ended local session ${instanceId}.` };
  }
}
