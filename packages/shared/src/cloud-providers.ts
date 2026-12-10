import type {
  CloudProviderId,
  CloudProviderMeta,
  CloudProvidersState,
  CloudProviderStatus
} from './types.js';

export const CLOUD_PROVIDER_IDS: readonly CloudProviderId[] = [
  'gpuai',
  'fly',
  'homelab',
  'windows-gpu'
] as const;

export function isCloudProviderId(value: unknown): value is CloudProviderId {
  return (
    typeof value === 'string' &&
    (CLOUD_PROVIDER_IDS as readonly string[]).includes(value)
  );
}

export const CLOUD_PROVIDER_META: CloudProviderMeta[] = [
  {
    id: 'gpuai',
    name: 'GPU.ai Cloud GPUs',
    shortName: 'GPU.ai',
    role: 'Tier 2 Linux GPU Gaming & 3D Studio',
    description:
      'On-demand Linux GPU containers (RTX 4090, L40S, A10G, L4) via api.gpu.ai/v1 with automatic budget caps and idle shutdown.',
    guestOs: 'linux',
    streamProtocols: ['moonlight-wireguard', 'webrtc-selkies'],
    computeTiers: ['tier2-linux-gpu'],
    requiresCredential: true,
    credentialLabel: 'GPU.ai API Key',
    credentialPlaceholder: 'gpu_...',
    defaultEndpoint: 'https://api.gpu.ai/v1',
    defaultRegion: 'us-east-1',
    defaultGpuType: 'rtx-4090',
    defaultMaxPricePerHourUsd: 0.65,
    estimatedHourlyRange: '$0.35 – $1.10 / hr',
    portalUrl: 'https://gpu.ai',
    portalLabel: 'Open GPU.ai Console',
    accentColor: '#10B981',
    badgeLabel: 'Linux GPU • Moonlight',
    supportsSuspendResume: false,
    supportsRegion: true,
    supportsGpuType: true,
    gpuOptions: [
      { id: 'rtx-4090', label: 'NVIDIA RTX 4090 (24 GB)', note: 'Best for 60–120fps shaders' },
      { id: 'l4', label: 'NVIDIA L4 (24 GB)', note: 'Low cost • Great for Blender & Godot' },
      { id: 'a10g', label: 'NVIDIA A10G (24 GB)', note: 'Balanced cloud gaming' },
      { id: 'l40s', label: 'NVIDIA L40S (48 GB)', note: 'Heavy 3D & local AI' }
    ],
    regionOptions: [
      { id: 'us-east-1', label: 'US East (Virginia)' },
      { id: 'us-west-2', label: 'US West (Oregon)' },
      { id: 'eu-central-1', label: 'EU Central (Frankfurt)' }
    ]
  },
  {
    id: 'fly',
    name: 'Fly.io Machines',
    shortName: 'Fly.io',
    role: 'Tier 1 Fast Linux CPU MicroVMs',
    description:
      'Sub-10-second Firecracker microVMs streaming Scratch, VS Code, Godot 2D, and Kid-Safe Chromium over zero-NAT WebRTC (Selkies).',
    guestOs: 'linux',
    streamProtocols: ['webrtc-selkies'],
    computeTiers: ['tier1-linux-cpu'],
    requiresCredential: true,
    credentialLabel: 'Fly.io API Token',
    credentialPlaceholder: 'FlyV1 ...',
    defaultEndpoint: 'https://api.machines.dev/v1',
    defaultAppName: 'pepperai-linux-cpu',
    defaultRegion: 'iad',
    defaultMaxPricePerHourUsd: 0.08,
    estimatedHourlyRange: '$0.03 – $0.08 / hr',
    portalUrl: 'https://fly.io/dashboard',
    portalLabel: 'Open Fly.io Dashboard',
    accentColor: '#7C3AED',
    badgeLabel: 'Linux CPU • WebRTC',
    supportsSuspendResume: true,
    supportsAppName: true,
    supportsRegion: true,
    regionOptions: [
      { id: 'iad', label: 'Ashburn, VA (iad)' },
      { id: 'ord', label: 'Chicago, IL (ord)' },
      { id: 'sjc', label: 'San Jose, CA (sjc)' },
      { id: 'dfw', label: 'Dallas, TX (dfw)' },
      { id: 'lhr', label: 'London, UK (lhr)' },
      { id: 'fra', label: 'Frankfurt, DE (fra)' }
    ]
  },
  {
    id: 'homelab',
    name: 'Homelab / Home PC',
    shortName: 'Homelab LAN',
    role: 'Zero-Cost LAN Sunshine, Proxmox & Docker Host',
    description:
      'Stream at $0/hr over home Wi-Fi or Ethernet from a parent gaming PC running Sunshine, or a Proxmox/Docker host running Selkies WebRTC.',
    guestOs: 'hybrid',
    streamProtocols: ['moonlight-wireguard', 'webrtc-selkies', 'local-ram'],
    computeTiers: ['tier0-local', 'tier1-linux-cpu', 'tier2-linux-gpu', 'tier2-windows-gpu'],
    requiresCredential: false,
    credentialLabel: 'Optional Sunshine PIN / Shared Token',
    credentialPlaceholder: 'Optional PIN or pairing secret',
    defaultEndpoint: '',
    defaultMaxPricePerHourUsd: 0,
    estimatedHourlyRange: '$0.00 / hr',
    accentColor: '#0EA5A4',
    badgeLabel: 'LAN • $0 Free',
    supportsSuspendResume: true,
    supportsWebRtcUrl: true
  },
  {
    id: 'windows-gpu',
    name: 'Windows GPU Cloud',
    shortName: 'Windows GPU',
    role: 'Tier 2 Windows 11 Gaming (Roblox, Fortnite, Game Pass)',
    description:
      'Windows 11 GPU cloud VMs (TensorDock / AWS G5) bootstrapped with Sunshine NVENC, WireGuard, ViGEmBus controller, and cloud save sync.',
    guestOs: 'windows',
    streamProtocols: ['moonlight-wireguard'],
    computeTiers: ['tier2-windows-gpu'],
    requiresCredential: true,
    credentialLabel: 'TensorDock / Windows Cloud API Key',
    credentialPlaceholder: 'td_... or access key',
    defaultEndpoint: 'https://marketplace.tensordock.com/api/v0',
    defaultRegion: 'us-east-1',
    defaultGpuType: 'a10g',
    defaultMaxPricePerHourUsd: 1.2,
    estimatedHourlyRange: '$0.55 – $1.20 / hr',
    portalUrl: 'https://console.tensordock.com',
    portalLabel: 'Open TensorDock Console',
    accentColor: '#2563EB',
    badgeLabel: 'Windows 11 • Moonlight',
    supportsSuspendResume: true,
    supportsRegion: true,
    supportsGpuType: true,
    gpuOptions: [
      { id: 'a10g', label: 'NVIDIA A10G (24 GB)', note: 'AWS G5 / TensorDock recommended' },
      { id: 'rtx-4090', label: 'NVIDIA RTX 4090 (24 GB)', note: 'Max 120fps fidelity' },
      { id: 'l4', label: 'NVIDIA L4 (24 GB)', note: 'Budget 1080p60 Windows gaming' }
    ],
    regionOptions: [
      { id: 'us-east-1', label: 'US East' },
      { id: 'us-west-2', label: 'US West' },
      { id: 'eu-west-1', label: 'EU West' }
    ]
  }
];

export const CLOUD_PROVIDER_META_MAP: Record<CloudProviderId, CloudProviderMeta> = {
  gpuai: CLOUD_PROVIDER_META[0],
  fly: CLOUD_PROVIDER_META[1],
  homelab: CLOUD_PROVIDER_META[2],
  'windows-gpu': CLOUD_PROVIDER_META[3]
};

export function createDefaultCloudProviderStatus(id: CloudProviderId): CloudProviderStatus {
  const meta = CLOUD_PROVIDER_META_MAP[id];
  return {
    id: meta.id,
    name: meta.name,
    role: meta.role,
    enabled: true,
    liveMode: false, // Safe Sandbox ($0) by default until parent explicitly enables Live Mode
    configured: false,
    ...(meta.defaultEndpoint !== undefined ? { endpoint: meta.defaultEndpoint } : {}),
    ...(meta.supportsWebRtcUrl ? { webrtcUrl: '' } : {}),
    ...(meta.defaultAppName !== undefined ? { appName: meta.defaultAppName } : {}),
    ...(meta.defaultRegion !== undefined ? { region: meta.defaultRegion } : {}),
    ...(meta.defaultGpuType !== undefined ? { gpuType: meta.defaultGpuType } : {}),
    ...(meta.defaultMaxPricePerHourUsd !== undefined
      ? { maxPricePerHourUsd: meta.defaultMaxPricePerHourUsd }
      : {})
  };
}

export function createDefaultCloudProvidersState(): CloudProvidersState {
  return {
    providers: {
      gpuai: createDefaultCloudProviderStatus('gpuai'),
      fly: createDefaultCloudProviderStatus('fly'),
      homelab: createDefaultCloudProviderStatus('homelab'),
      'windows-gpu': createDefaultCloudProviderStatus('windows-gpu')
    },
    preferHomelabFirst: true,
    autoTerminateMinutes: 30
  };
}
