import type { CatalogItem, InstallSourceType } from './types.js';

export const PEPPER_CATALOG: CatalogItem[] = [
  {
    id: 'pixel-sketch',
    title: 'Pepper Pixel Sketch',
    tagline: 'Paint sprites, comic heroes, and animations right in RAM',
    category: 'create',
    computeTier: 'tier0-local',
    guestOs: 'none',
    streamProtocol: 'local-ram',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'tier0-local-arcade'],
    accentColor: '#FF6B35',
    badgeLabel: 'Instant Local • Free',
    controllerSupport: 'full',
    localSandboxMode: 'pixel-sketch',
    warmupTopic: 'art',
    keywords: ['draw', 'paint', 'sketch', 'pixel', 'comic', 'art', 'color', 'spaceship']
  },
  {
    id: 'math-rocket',
    title: 'Astro Math Rocket',
    tagline: 'Blast through asteroid equations with Pepper as co-pilot',
    category: 'learn',
    computeTier: 'tier0-local',
    guestOs: 'none',
    streamProtocol: 'local-ram',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'tier0-local-arcade'],
    accentColor: '#0EA5A4',
    badgeLabel: 'Instant Local • Free',
    controllerSupport: 'full',
    localSandboxMode: 'math-rocket',
    warmupTopic: 'space',
    keywords: ['math', 'homework', 'multiply', 'multiplication', 'numbers', 'rocket', 'quiz', 'learn', 'study']
  },
  {
    id: 'story-studio',
    title: 'Pepper Story Studio',
    tagline: 'Co-write voiced choose-your-own adventures with Pepper',
    category: 'learn',
    computeTier: 'tier0-local',
    guestOs: 'none',
    streamProtocol: 'local-ram',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'tier0-local-arcade'],
    accentColor: '#D97706',
    badgeLabel: 'Instant Local • Free',
    controllerSupport: 'voice-and-touch',
    localSandboxMode: 'story-studio',
    warmupTopic: 'stories',
    keywords: ['story', 'book', 'write', 'adventure', 'dragon', 'bedtime', 'read', 'tale']
  },
  {
    id: 'scratch-lab',
    title: 'Scratch & Python Lab',
    tagline: 'Build playable games and robots on a fast Linux Cloud VM',
    category: 'create',
    computeTier: 'tier1-linux-cpu',
    guestOs: 'linux',
    streamProtocol: 'webrtc-selkies',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.05,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'stream-webrtc-selkies'],
    accentColor: '#2563EB',
    badgeLabel: 'Linux CPU VM • WebRTC',
    controllerSupport: 'partial',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-cpu-webrtc:latest',
    warmupTopic: 'coding',
    keywords: ['scratch', 'code', 'coding', 'python', 'program', 'robot', 'game dev', 'vscode']
  },
  {
    id: 'safe-explorer',
    title: 'Kid-Safe Discovery Web',
    tagline: 'Sandboxed cloud Chromium with allowlisted science & museum sites',
    category: 'explore',
    computeTier: 'tier1-linux-cpu',
    guestOs: 'linux',
    streamProtocol: 'webrtc-selkies',
    minAgeTier: 'builder',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.04,
    requiredModules: ['theme-kid-pack', 'stream-webrtc-selkies'],
    accentColor: '#059669',
    badgeLabel: 'Linux CPU VM • WebRTC',
    controllerSupport: 'partial',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-cpu-webrtc:latest',
    warmupTopic: 'science',
    keywords: ['browse', 'browser', 'internet', 'wiki', 'science', 'research', 'nasa', 'dinosaurs']
  },
  {
    id: 'minecraft-shaders',
    title: 'Minecraft Worlds + Shaders',
    tagline: 'Ray-traced voxel worlds streamed from a Linux GPU cloud node',
    category: 'play',
    computeTier: 'tier2-linux-gpu',
    guestOs: 'linux',
    streamProtocol: 'moonlight-wireguard',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.39,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'stream-moonlight-wg'],
    accentColor: '#16A34A',
    badgeLabel: 'GPU.ai Linux GPU • 120fps',
    controllerSupport: 'full',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-gpu-gaming:latest',
    warmupTopic: 'minecraft',
    keywords: ['minecraft', 'blocks', 'volcano', 'castle', 'shaders', 'mine', 'craft', 'survival', 'creative']
  },
  {
    id: 'blender-3d-maker',
    title: '3D Character & World Forge',
    tagline: 'Sculpt and render Pixar-style 3D scenes with cloud GPU power',
    category: 'create',
    computeTier: 'tier2-linux-gpu',
    guestOs: 'linux',
    streamProtocol: 'moonlight-wireguard',
    minAgeTier: 'builder',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.45,
    requiredModules: ['theme-kid-pack', 'stream-moonlight-wg'],
    accentColor: '#EA580C',
    badgeLabel: 'GPU.ai Linux GPU • 60fps',
    controllerSupport: 'partial',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-gpu-gaming:latest',
    warmupTopic: 'art',
    keywords: ['blender', '3d', 'model', 'sculpt', 'animate', 'render', 'movie', 'world']
  },
  {
    id: 'roblox-windows-gpu',
    title: 'Roblox Studio & Worlds',
    tagline: 'Native Windows GPU cloud console with full controller rumble',
    category: 'play',
    computeTier: 'tier2-windows-gpu',
    guestOs: 'windows',
    streamProtocol: 'moonlight-wireguard',
    minAgeTier: 'builder',
    requiresParentApproval: true,
    estimatedCostPerHourUsd: 0.68,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'stream-moonlight-wg'],
    accentColor: '#E11D48',
    badgeLabel: 'Windows GPU VM • Moonlight',
    controllerSupport: 'full',
    warmupTopic: 'gaming',
    keywords: ['roblox', 'obby', 'tycoon', 'windows', 'studio']
  },
  {
    id: 'fortnite-windows-gpu',
    title: 'Fortnite Creative Arena',
    tagline: '120fps Windows 11 GPU cloud VM with Sunshine + WireGuard',
    category: 'play',
    computeTier: 'tier2-windows-gpu',
    guestOs: 'windows',
    streamProtocol: 'moonlight-wireguard',
    minAgeTier: 'teen',
    requiresParentApproval: true,
    estimatedCostPerHourUsd: 0.85,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'stream-moonlight-wg'],
    accentColor: '#0284C7',
    badgeLabel: 'Windows GPU VM • 120fps',
    controllerSupport: 'full',
    warmupTopic: 'gaming',
    keywords: ['fortnite', 'battle royale', 'creative', 'lego fortnite', 'racing']
  }
];

export const CURATED_STORE_APPS: CatalogItem[] = [
  {
    id: 'store-godot-engine',
    title: 'Godot Engine 4',
    tagline: 'Open-source 2D & 3D game engine for building indie games on Linux Cloud VMs',
    category: 'create',
    computeTier: 'tier1-linux-cpu',
    guestOs: 'linux',
    streamProtocol: 'webrtc-selkies',
    minAgeTier: 'builder',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.06,
    requiredModules: ['theme-kid-pack', 'stream-webrtc-selkies'],
    accentColor: '#478CBF',
    badgeLabel: 'Flatpak • Linux CPU',
    controllerSupport: 'partial',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-cpu-webrtc:latest',
    warmupTopic: 'coding',
    keywords: ['godot', 'game engine', 'gdscript', 'indie', '2d', '3d', 'game dev'],
    sourceType: 'flatpak',
    installRecipe: {
      sourceType: 'flatpak',
      sourceRef: 'org.godotengine.Godot',
      packageId: 'org.godotengine.Godot',
      detectedStack: 'flatpak',
      installCommands: ['flatpak install -y flathub org.godotengine.Godot'],
      launchCommand: 'flatpak run org.godotengine.Godot'
    }
  },
  {
    id: 'store-krita-studio',
    title: 'Krita Studio',
    tagline: 'Pro-grade digital painting, manga brushes, and frame-by-frame animation',
    category: 'create',
    computeTier: 'tier1-linux-cpu',
    guestOs: 'linux',
    streamProtocol: 'webrtc-selkies',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.05,
    requiredModules: ['theme-kid-pack', 'stream-webrtc-selkies'],
    accentColor: '#EC4899',
    badgeLabel: 'Flatpak • Linux CPU',
    controllerSupport: 'partial',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-cpu-webrtc:latest',
    warmupTopic: 'art',
    keywords: ['krita', 'paint', 'draw', 'illustration', 'anime', 'comics', 'art'],
    sourceType: 'flatpak',
    installRecipe: {
      sourceType: 'flatpak',
      sourceRef: 'org.kde.krita',
      packageId: 'org.kde.krita',
      detectedStack: 'flatpak',
      installCommands: ['flatpak install -y flathub org.kde.krita'],
      launchCommand: 'flatpak run org.kde.krita'
    }
  },
  {
    id: 'store-supertuxkart',
    title: 'SuperTuxKart',
    tagline: 'Fast, colorful open-source kart racing with full gamepad support',
    category: 'play',
    computeTier: 'tier2-linux-gpu',
    guestOs: 'linux',
    streamProtocol: 'moonlight-wireguard',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.32,
    requiredModules: ['theme-kid-pack', 'stream-moonlight-wg'],
    accentColor: '#F59E0B',
    badgeLabel: 'Flatpak • Linux GPU',
    controllerSupport: 'full',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-gpu-gaming:latest',
    warmupTopic: 'gaming',
    keywords: ['supertuxkart', 'kart', 'racing', 'arcade', 'cars', 'multiplayer'],
    sourceType: 'flatpak',
    installRecipe: {
      sourceType: 'flatpak',
      sourceRef: 'net.supertuxkart.SuperTuxKart',
      packageId: 'net.supertuxkart.SuperTuxKart',
      detectedStack: 'flatpak',
      installCommands: ['flatpak install -y flathub net.supertuxkart.SuperTuxKart'],
      launchCommand: 'flatpak run net.supertuxkart.SuperTuxKart'
    }
  },
  {
    id: 'store-retroarch',
    title: 'RetroArch Classic Arcade',
    tagline: 'Unified controller-first retro console frontend for homebrew & classics',
    category: 'play',
    computeTier: 'tier1-linux-cpu',
    guestOs: 'linux',
    streamProtocol: 'webrtc-selkies',
    minAgeTier: 'builder',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.06,
    requiredModules: ['theme-kid-pack', 'stream-webrtc-selkies'],
    accentColor: '#6366F1',
    badgeLabel: 'Flatpak • Linux CPU',
    controllerSupport: 'full',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-cpu-webrtc:latest',
    warmupTopic: 'gaming',
    keywords: ['retroarch', 'retro', 'arcade', 'emulator', 'homebrew', 'controller'],
    sourceType: 'flatpak',
    installRecipe: {
      sourceType: 'flatpak',
      sourceRef: 'org.libretro.RetroArch',
      packageId: 'org.libretro.RetroArch',
      detectedStack: 'flatpak',
      installCommands: ['flatpak install -y flathub org.libretro.RetroArch'],
      launchCommand: 'flatpak run org.libretro.RetroArch'
    }
  },
  {
    id: 'store-vscode-linux',
    title: 'VS Code Studio',
    tagline: 'Full Visual Studio Code IDE on a cloud Linux VM with Git & Python',
    category: 'create',
    computeTier: 'tier1-linux-cpu',
    guestOs: 'linux',
    streamProtocol: 'webrtc-selkies',
    minAgeTier: 'builder',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.05,
    requiredModules: ['theme-kid-pack', 'stream-webrtc-selkies'],
    accentColor: '#007ACC',
    badgeLabel: 'APT • Linux CPU',
    controllerSupport: 'partial',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-cpu-webrtc:latest',
    warmupTopic: 'coding',
    keywords: ['vscode', 'visual studio code', 'ide', 'code', 'typescript', 'python', 'git'],
    sourceType: 'apt',
    installRecipe: {
      sourceType: 'apt',
      sourceRef: 'code',
      packageId: 'code',
      detectedStack: 'apt',
      installCommands: ['apt-get update && apt-get install -y code'],
      launchCommand: 'code --no-sandbox /workspace/apps'
    }
  },
  {
    id: 'store-prism-minecraft',
    title: 'Prism Minecraft Launcher',
    tagline: 'Custom modpacks, shaders, and synced worlds on a Linux GPU gaming node',
    category: 'play',
    computeTier: 'tier2-linux-gpu',
    guestOs: 'linux',
    streamProtocol: 'moonlight-wireguard',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.39,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'stream-moonlight-wg'],
    accentColor: '#22C55E',
    badgeLabel: 'Prism • Linux GPU',
    controllerSupport: 'full',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-gpu-gaming:latest',
    warmupTopic: 'minecraft',
    keywords: ['prism', 'minecraft', 'modpacks', 'fabric', 'forge', 'shaders'],
    sourceType: 'prism-minecraft',
    installRecipe: {
      sourceType: 'prism-minecraft',
      sourceRef: 'org.prismlauncher.PrismLauncher',
      packageId: 'org.prismlauncher.PrismLauncher',
      detectedStack: 'flatpak',
      installCommands: ['flatpak install -y flathub org.prismlauncher.PrismLauncher'],
      launchCommand: 'flatpak run org.prismlauncher.PrismLauncher'
    }
  },
  {
    id: 'store-steam-proton-hub',
    title: 'Steam + Proton Gaming Hub',
    tagline: 'Big Picture Mode on Linux GPU cloud VMs with Proton compatibility',
    category: 'play',
    computeTier: 'tier2-linux-gpu',
    guestOs: 'linux',
    streamProtocol: 'moonlight-wireguard',
    minAgeTier: 'builder',
    requiresParentApproval: true,
    estimatedCostPerHourUsd: 0.45,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'stream-moonlight-wg'],
    accentColor: '#1B2838',
    badgeLabel: 'Steam • Linux GPU',
    controllerSupport: 'full',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-gpu-gaming:latest',
    warmupTopic: 'gaming',
    keywords: ['steam', 'proton', 'pc games', 'big picture', 'library', 'gaming'],
    sourceType: 'steam',
    installRecipe: {
      sourceType: 'steam',
      sourceRef: 'steam-client',
      packageId: 'com.valvesoftware.Steam',
      detectedStack: 'steam',
      installCommands: ['flatpak install -y flathub com.valvesoftware.Steam'],
      launchCommand: 'flatpak run com.valvesoftware.Steam -bigpicture'
    }
  },
  {
    id: 'store-stardew-valley',
    title: 'Stardew Valley (Steam)',
    tagline: 'Cozy pixel-art farming RPG via Steam AppID 413150 with cloud save sync',
    category: 'play',
    computeTier: 'tier2-linux-gpu',
    guestOs: 'linux',
    streamProtocol: 'moonlight-wireguard',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0.35,
    requiredModules: ['theme-kid-pack', 'stream-moonlight-wg'],
    accentColor: '#84CC16',
    badgeLabel: 'Steam 413150 • GPU',
    controllerSupport: 'full',
    vmImage: 'ghcr.io/jdmiami/pepperai-linux-gpu-gaming:latest',
    warmupTopic: 'gaming',
    keywords: ['stardew', 'stardew valley', 'farming', 'cozy', 'rpg', 'steam'],
    sourceType: 'steam',
    installRecipe: {
      sourceType: 'steam',
      sourceRef: '413150',
      steamAppId: '413150',
      detectedStack: 'steam',
      installCommands: ['steam steam://install/413150'],
      launchCommand: 'steam -bigpicture steam://rungameid/413150'
    }
  },
  {
    id: 'store-turbowarp-scratch',
    title: 'TurboWarp Scratch Studio',
    tagline: 'Instant high-speed Scratch block coding studio right in the browser — free!',
    category: 'create',
    computeTier: 'tier0-local',
    guestOs: 'none',
    streamProtocol: 'local-ram',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack'],
    accentColor: '#FF4C4C',
    badgeLabel: 'Instant Web App • Free',
    controllerSupport: 'partial',
    warmupTopic: 'coding',
    keywords: ['turbowarp', 'scratch', 'blocks', 'coding', 'animation', 'free', 'web'],
    webAppUrl: 'https://turbowarp.org/editor',
    sourceType: 'web-app',
    installRecipe: {
      sourceType: 'web-app',
      sourceRef: 'https://turbowarp.org/editor',
      webUrl: 'https://turbowarp.org/editor',
      detectedStack: 'web-app',
      installCommands: []
    }
  },
  {
    id: 'store-excalidraw',
    title: 'Excalidraw Whiteboard',
    tagline: 'Hand-drawn diagrams, mind maps, and comic storyboards — instant & free',
    category: 'create',
    computeTier: 'tier0-local',
    guestOs: 'none',
    streamProtocol: 'local-ram',
    minAgeTier: 'explorer',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0,
    requiredModules: ['theme-kid-pack'],
    accentColor: '#6965DB',
    badgeLabel: 'Instant Web App • Free',
    controllerSupport: 'voice-and-touch',
    warmupTopic: 'art',
    keywords: ['excalidraw', 'whiteboard', 'diagram', 'sketch', 'draw', 'free', 'web'],
    webAppUrl: 'https://excalidraw.com',
    sourceType: 'web-app',
    installRecipe: {
      sourceType: 'web-app',
      sourceRef: 'https://excalidraw.com',
      webUrl: 'https://excalidraw.com',
      detectedStack: 'web-app',
      installCommands: []
    }
  },
  {
    id: 'store-photopea',
    title: 'Photopea Creative Editor',
    tagline: 'Full layered photo, poster, and thumbnail design studio right in the browser',
    category: 'create',
    computeTier: 'tier0-local',
    guestOs: 'none',
    streamProtocol: 'local-ram',
    minAgeTier: 'builder',
    requiresParentApproval: false,
    estimatedCostPerHourUsd: 0,
    requiredModules: ['theme-kid-pack'],
    accentColor: '#18A497',
    badgeLabel: 'Instant Web App • Free',
    controllerSupport: 'partial',
    warmupTopic: 'art',
    keywords: ['photopea', 'photoshop', 'photo', 'design', 'layers', 'poster', 'web'],
    webAppUrl: 'https://www.photopea.com',
    sourceType: 'web-app',
    installRecipe: {
      sourceType: 'web-app',
      sourceRef: 'https://www.photopea.com',
      webUrl: 'https://www.photopea.com',
      detectedStack: 'web-app',
      installCommands: []
    }
  },
  {
    id: 'store-roblox-winget',
    title: 'Roblox Player (Winget)',
    tagline: 'Auto-installed Windows 11 Roblox Player on a Windows GPU Moonlight VM',
    category: 'play',
    computeTier: 'tier2-windows-gpu',
    guestOs: 'windows',
    streamProtocol: 'moonlight-wireguard',
    minAgeTier: 'builder',
    requiresParentApproval: true,
    estimatedCostPerHourUsd: 0.68,
    requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'stream-moonlight-wg'],
    accentColor: '#E11D48',
    badgeLabel: 'Winget • Windows GPU',
    controllerSupport: 'full',
    warmupTopic: 'gaming',
    keywords: ['roblox', 'winget', 'windows', 'games', 'obby', 'multiplayer'],
    sourceType: 'winget',
    installRecipe: {
      sourceType: 'winget',
      sourceRef: 'Roblox.Roblox',
      packageId: 'Roblox.Roblox',
      detectedStack: 'winget',
      installCommands: [
        'winget install --id Roblox.Roblox --silent --accept-package-agreements --accept-source-agreements'
      ],
      launchCommand: 'Start-Process roblox-player:'
    }
  }
];

function normalizeSourceRef(sourceType: InstallSourceType, sourceRef: string): string {
  const trimmed = sourceRef.trim();
  if (sourceType === 'web-app' || sourceType === 'github-repo') {
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
  return trimmed.toLowerCase();
}

export function findCatalogItem(id: string, extraCatalog?: CatalogItem[]): CatalogItem | undefined {
  return (
    PEPPER_CATALOG.find((item) => item.id === id) ??
    extraCatalog?.find((item) => item.id === id)
  );
}

export function findStoreApp(id: string): CatalogItem | undefined {
  return CURATED_STORE_APPS.find((item) => item.id === id);
}

export function findStoreAppBySource(
  sourceType: InstallSourceType,
  sourceRef: string
): CatalogItem | undefined {
  const target = normalizeSourceRef(sourceType, sourceRef);
  if (!target) return undefined;
  return CURATED_STORE_APPS.find((item) => {
    const itemType = item.sourceType ?? item.installRecipe?.sourceType;
    const itemRef = item.installRecipe?.sourceRef ?? item.webAppUrl;
    if (itemType !== sourceType || !itemRef) return false;
    return normalizeSourceRef(sourceType, itemRef) === target;
  });
}
