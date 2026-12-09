import type { ThinClientModule, ComputeTier } from './types.js';

export const THIN_CLIENT_MODULES: ThinClientModule[] = [
  {
    id: 'theme-kid-pack',
    name: 'Console Theme & Audio Pack',
    version: '0.1.0',
    sizeMb: 2.1,
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    mountPath: '/run/pepper/modules/theme-kid-pack',
    description: 'Personalized avatar cosmetics, tactile console sounds, and high-DPI badges.',
    requiredForTiers: ['tier0-local', 'tier1-linux-cpu', 'tier2-linux-gpu', 'tier2-windows-gpu'],
    downloadPath: '/api/v1/modules/bundle/theme-kid-pack.tar.zst'
  },
  {
    id: 'pepper-voice-pack',
    name: 'Pepper Voice & Wake-Word Pack',
    version: '0.1.0',
    sizeMb: 4.2,
    sha256: '4a7d1ed414474e4033ac29ccb8653d9b4a7d1ed414474e4033ac29ccb8653d9b',
    mountPath: '/run/pepper/modules/pepper-voice-pack',
    description: 'Lightweight local VAD, push-to-talk audio bridge, and kid-safe earcons.',
    requiredForTiers: ['tier0-local', 'tier1-linux-cpu', 'tier2-linux-gpu', 'tier2-windows-gpu'],
    downloadPath: '/api/v1/modules/bundle/pepper-voice-pack.tar.zst'
  },
  {
    id: 'tier0-local-arcade',
    name: 'Tier 0 Local RAM Studio & Arcade',
    version: '0.1.0',
    sizeMb: 6.8,
    sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
    mountPath: '/run/pepper/modules/tier0-local-arcade',
    description: 'Zero-cost local RAM creative studio (Pixel Sketch, Math Rocket, Story Studio).',
    requiredForTiers: ['tier0-local'],
    downloadPath: '/api/v1/modules/bundle/tier0-local-arcade.squashfs'
  },
  {
    id: 'stream-webrtc-selkies',
    name: 'WebRTC Selkies Stream Client',
    version: '0.1.0',
    sizeMb: 11.4,
    sha256: '60303ae22b998861bce3b28f33eec1be758a213c86c93c076dbe9f558c11c752',
    mountPath: '/run/pepper/modules/stream-webrtc-selkies',
    description: 'Hardware-decoded WebRTC video/audio receiver + gamepad DataChannel for Linux CPU VMs & strict-NAT fallback.',
    requiredForTiers: ['tier1-linux-cpu', 'tier2-linux-gpu'],
    downloadPath: '/api/v1/modules/bundle/stream-webrtc-selkies.squashfs'
  },
  {
    id: 'stream-moonlight-wg',
    name: 'Moonlight + WireGuard Gaming Client',
    version: '0.1.0',
    sizeMb: 18.6,
    sha256: 'fd61a03af4f77d870fc21e05e7e80678095c92d808cfb3b5c279ee04c74aca13',
    mountPath: '/run/pepper/modules/stream-moonlight-wg',
    description: 'Ultra-low-latency 60–120fps Moonlight client, WireGuard ephemeral tunnel, and SDL2 controller rumble mappings.',
    requiredForTiers: ['tier2-linux-gpu', 'tier2-windows-gpu'],
    downloadPath: '/api/v1/modules/bundle/stream-moonlight-wg.squashfs'
  }
];

export function getModulesByIds(ids: string[]): ThinClientModule[] {
  const map = new Map(THIN_CLIENT_MODULES.map((m) => [m.id, m]));
  return ids.map((id) => map.get(id)).filter((m): m is ThinClientModule => Boolean(m));
}

export function getModulesForTier(tier: ComputeTier): ThinClientModule[] {
  return THIN_CLIENT_MODULES.filter((m) => m.requiredForTiers.includes(tier));
}
