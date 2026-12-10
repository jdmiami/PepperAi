import crypto from 'node:crypto';
import type { ProviderConfigSummary } from '@pepperai/shared';
import type { ProvisionRequest, ProvisionedVm, VmProviderAdapter } from './types.js';

/**
 * Local / Homelab provider (Docker / KVM / Proxmox / Parent's Home Gaming PC).
 * Always available out of the box at $0/hr for local dev testing or home-LAN streaming.
 */
export class HomelabProvider implements VmProviderAdapter {
  public readonly id = 'homelab' as const;

  getSummary(): ProviderConfigSummary {
    const customHost = process.env.PEPPER_HOMELAB_SUNSHINE_HOST || process.env.PEPPER_HOMELAB_WEBRTC_URL;
    return {
      id: 'homelab',
      name: 'Local & Homelab (Docker / Proxmox / Home PC)',
      guestOs: 'hybrid',
      configured: true,
      mode: customHost ? 'live' : 'sandbox',
      supportsSuspendResume: true,
      description: 'Stream for $0/hr from local RAM sandboxes, Docker containers, Proxmox VMs, or a parent gaming PC on your LAN.',
      estimatedHourlyRange: '$0.00 / hr'
    };
  }

  async provision(req: ProvisionRequest): Promise<ProvisionedVm> {
    const instanceId = `local-${crypto.randomBytes(3).toString('hex')}`;
    const isTier0 = req.app.computeTier === 'tier0-local';
    const customWebRtc = process.env.PEPPER_HOMELAB_WEBRTC_URL;
    const customSunshine = process.env.PEPPER_HOMELAB_SUNSHINE_HOST;

    return {
      providerId: isTier0 ? 'local' : 'homelab',
      instanceId,
      costPerHourUsd: 0,
      streamProtocol: req.app.streamProtocol,
      streamEndpoint: {
        protocol: req.app.streamProtocol,
        url: req.app.webAppUrl || (!isTier0 && customWebRtc ? customWebRtc : undefined),
        host: !isTier0 && customSunshine ? customSunshine : '127.0.0.1',
        port: req.app.streamProtocol === 'moonlight-wireguard' ? 47989 : undefined,
        fpsTarget: isTier0 ? 60 : 120,
        resolution: '1920x1080',
        latencyMs: isTier0 ? 2 : 5,
        mode: req.app.webAppUrl || customWebRtc || customSunshine ? 'live' : 'interactive-sandbox'
      },
      bootstrapNote: req.app.webAppUrl
        ? `Opened instant Tier 0 Web App (${req.app.webAppUrl}) directly in thin-client browser ($0/hr).`
        : isTier0
          ? 'Loaded Tier 0 module directly into thin-client RAM ($0/hr).'
          : 'Connected to zero-cost Homelab / Local Sandbox target.'
    };
  }

  async suspend(instanceId: string): Promise<{ suspended: boolean; note: string }> {
    return { suspended: true, note: `Saved state and released local session ${instanceId}.` };
  }

  async terminate(instanceId: string): Promise<{ terminated: boolean; note: string }> {
    return { terminated: true, note: `Ended local session ${instanceId}.` };
  }
}
