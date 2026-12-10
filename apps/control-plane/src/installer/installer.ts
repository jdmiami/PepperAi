import {
  CURATED_STORE_APPS,
  evaluateInstallPolicy,
  findStoreApp,
  findStoreAppBySource,
  type CatalogItem,
  type ComputeTier,
  type InstallCatalogRequest,
  type InstallRecipe,
  type InstallResult,
  type InstallSourceType
} from '@pepperai/shared';
import type { HouseholdStore } from '../store.js';

const SHELL_METACHARS = /[;`|<>\\'"$\x00-\x1f\x7f]|&&|\|\|/;
const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})$/;
const GITHUB_REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export interface GithubRepoInspection {
  owner: string;
  repo: string;
  fullName: string;
  repoUrl: string;
  description: string;
  stars: number;
  language: string | null;
  defaultBranch: string;
  topics: string[];
  detectedStack: string;
  suggestedTitle: string;
  suggestedCategory: CatalogItem['category'];
  suggestedComputeTier: ComputeTier;
  fetchedLive: boolean;
  recipe: InstallRecipe;
}

export type ExtendedInstallResult = InstallResult & {
  approvalRequired?: boolean;
};

export interface InstallAppRequest extends InstallCatalogRequest {
  curatedAppId?: string;
}

function toTitleCaseSlug(raw: string): string {
  return raw
    .replace(/\.git$/i, '')
    .split(/[-_./]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function toSafeId(prefix: string, raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${prefix}-${clean || 'app'}`;
}

function toSafeDirSlug(owner: string, repo: string): string {
  return `${owner}-${repo}`
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function normalizeGithubSlug(
  input: string
): { owner: string; repo: string; fullName: string; repoUrl: string } | null {
  const raw = input.trim();
  if (!raw || raw.length > 512 || /\s/.test(raw) || SHELL_METACHARS.test(raw) || raw.includes('..')) {
    return null;
  }

  let owner = '';
  let repo = '';

  if (/^https?:\/\//i.test(raw)) {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:') {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2) {
      return null;
    }
    owner = segments[0];
    repo = segments[1].replace(/\.git$/i, '');
  } else if (/^(?:www\.)?github\.com\//i.test(raw)) {
    const stripped = raw.replace(/^(?:www\.)?github\.com\//i, '');
    const segments = stripped.split('/').filter(Boolean);
    if (segments.length < 2) {
      return null;
    }
    owner = segments[0];
    repo = segments[1].replace(/\.git$/i, '');
  } else if (!raw.includes(':')) {
    const segments = raw.split('/').filter(Boolean);
    if (segments.length !== 2) {
      return null;
    }
    owner = segments[0];
    repo = segments[1].replace(/\.git$/i, '');
  } else {
    return null;
  }

  if (
    !GITHUB_OWNER_PATTERN.test(owner) ||
    !GITHUB_REPO_PATTERN.test(repo) ||
    owner === '.' ||
    repo === '.' ||
    owner.includes('..') ||
    repo.includes('..')
  ) {
    return null;
  }

  const fullName = `${owner}/${repo}`;
  return {
    owner,
    repo,
    fullName,
    repoUrl: `https://github.com/${fullName}`
  };
}

function tierDefaults(computeTier: ComputeTier): {
  guestOs: CatalogItem['guestOs'];
  streamProtocol: CatalogItem['streamProtocol'];
  requiredModules: string[];
  estimatedCostPerHourUsd: number;
  vmImage?: string;
} {
  switch (computeTier) {
    case 'tier0-local':
      return {
        guestOs: 'none',
        streamProtocol: 'local-ram',
        requiredModules: ['theme-kid-pack', 'pepper-voice-pack'],
        estimatedCostPerHourUsd: 0
      };
    case 'tier1-linux-cpu':
      return {
        guestOs: 'linux',
        streamProtocol: 'webrtc-selkies',
        requiredModules: ['theme-kid-pack', 'stream-webrtc-selkies'],
        estimatedCostPerHourUsd: 0.05,
        vmImage: 'ghcr.io/jdmiami/pepperai-linux-cpu-webrtc:latest'
      };
    case 'tier2-linux-gpu':
      return {
        guestOs: 'linux',
        streamProtocol: 'moonlight-wireguard',
        requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'stream-moonlight-wg'],
        estimatedCostPerHourUsd: 0.39,
        vmImage: 'ghcr.io/jdmiami/pepperai-linux-gpu-gaming:latest'
      };
    case 'tier2-windows-gpu':
      return {
        guestOs: 'windows',
        streamProtocol: 'moonlight-wireguard',
        requiredModules: ['theme-kid-pack', 'pepper-voice-pack', 'stream-moonlight-wg'],
        estimatedCostPerHourUsd: 0.68
      };
  }
}

function detectGithubStack(params: {
  fileNames: string[];
  language: string | null;
  topics: string[];
  repoUrl: string;
  dirSlug: string;
}): {
  detectedStack: string;
  installCommands: string[];
  launchCommand: string;
  suggestedCategory: CatalogItem['category'];
  suggestedComputeTier: ComputeTier;
} {
  const files = new Set(params.fileNames.map((f) => f.toLowerCase()));
  const lang = (params.language || '').toLowerCase();
  const targetDir = `/workspace/apps/${params.dirSlug}`;
  const cloneCmd = `git clone --depth 1 ${params.repoUrl} ${targetDir}`;
  const isGameish = params.topics.some((t) =>
    ['game', 'gamedev', 'godot', 'arcade', 'rpg', '3d', 'minecraft'].includes(t.toLowerCase())
  );

  if (files.has('project.godot') || lang === 'gdscript') {
    return {
      detectedStack: 'Godot',
      installCommands: [cloneCmd, `godot --path ${targetDir} --import || true`],
      launchCommand: `godot --path ${targetDir}`,
      suggestedCategory: 'play',
      suggestedComputeTier: 'tier1-linux-cpu'
    };
  }

  if (
    files.has('package.json') &&
    (files.has('vite.config.ts') || files.has('vite.config.js') || files.has('vite.config.mjs'))
  ) {
    return {
      detectedStack: 'Node/Vite',
      installCommands: [cloneCmd, `cd ${targetDir} && npm install`],
      launchCommand: `cd ${targetDir} && npm run dev -- --host 0.0.0.0`,
      suggestedCategory: isGameish ? 'play' : 'create',
      suggestedComputeTier: 'tier1-linux-cpu'
    };
  }

  if (files.has('package.json') || lang === 'typescript' || lang === 'javascript') {
    return {
      detectedStack: 'Node/Vite',
      installCommands: [cloneCmd, `cd ${targetDir} && npm install`],
      launchCommand: `cd ${targetDir} && npm start`,
      suggestedCategory: isGameish ? 'play' : 'create',
      suggestedComputeTier: 'tier1-linux-cpu'
    };
  }

  if (files.has('cargo.toml') || lang === 'rust') {
    return {
      detectedStack: 'Rust',
      installCommands: [cloneCmd, `cd ${targetDir} && cargo build --release`],
      launchCommand: `cd ${targetDir} && cargo run --release`,
      suggestedCategory: isGameish ? 'play' : 'create',
      suggestedComputeTier: 'tier1-linux-cpu'
    };
  }

  if (
    files.has('pyproject.toml') ||
    files.has('requirements.txt') ||
    files.has('main.py') ||
    files.has('app.py') ||
    lang === 'python'
  ) {
    const entry = files.has('app.py') ? 'app.py' : 'main.py';
    return {
      detectedStack: 'Python',
      installCommands: [
        cloneCmd,
        `cd ${targetDir} && (pip install -r requirements.txt || pip install -e . || true)`
      ],
      launchCommand: `cd ${targetDir} && python3 ${entry}`,
      suggestedCategory: isGameish ? 'play' : 'create',
      suggestedComputeTier: 'tier1-linux-cpu'
    };
  }

  if (files.has('dockerfile') || files.has('docker-compose.yml') || files.has('compose.yml')) {
    return {
      detectedStack: 'Docker',
      installCommands: [cloneCmd],
      launchCommand: `cd ${targetDir} && docker compose up`,
      suggestedCategory: 'create',
      suggestedComputeTier: 'tier1-linux-cpu'
    };
  }

  if (files.has('index.html') || lang === 'html') {
    return {
      detectedStack: 'HTML5/Web',
      installCommands: [cloneCmd],
      launchCommand: `cd ${targetDir} && python3 -m http.server 8080`,
      suggestedCategory: isGameish ? 'play' : 'explore',
      suggestedComputeTier: 'tier1-linux-cpu'
    };
  }

  return {
    detectedStack: 'Linux CLI',
    installCommands: [cloneCmd],
    launchCommand: `cd ${targetDir} && ls -la`,
    suggestedCategory: isGameish ? 'play' : 'create',
    suggestedComputeTier: 'tier1-linux-cpu'
  };
}

export class AppInstallerService {
  constructor(private readonly store: HouseholdStore) {}

  getStoreCatalog(): {
    curatedApps: CatalogItem[];
    installedApps: CatalogItem[];
    installedIds: string[];
  } {
    const installedApps = this.store.getState().installedApps;
    return {
      curatedApps: CURATED_STORE_APPS,
      installedApps,
      installedIds: installedApps.map((a) => a.id)
    };
  }

  async inspectGithubRepo(repoInput: string): Promise<GithubRepoInspection> {
    const normalized = normalizeGithubSlug(repoInput);
    if (!normalized) {
      throw new Error(
        'Invalid GitHub repository format. Use "owner/repo" or "https://github.com/owner/repo".'
      );
    }

    const { owner, repo, fullName, repoUrl } = normalized;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'PepperAi-ControlPlane/0.2.0'
    };
    if (process.env.GITHUB_TOKEN?.trim()) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN.trim()}`;
    }

    let description = `Open-source repository ${fullName} ready to run on a PepperAi Cloud VM.`;
    let stars = 0;
    let language: string | null = null;
    let defaultBranch = 'main';
    let topics: string[] = [];
    let fileNames: string[] = [];
    let fetchedLive = false;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const [repoRes, contentsRes] = await Promise.all([
        fetch(`https://api.github.com/repos/${owner}/${repo}`, {
          headers,
          signal: controller.signal
        }),
        fetch(`https://api.github.com/repos/${owner}/${repo}/contents`, {
          headers,
          signal: controller.signal
        })
      ]);

      if (repoRes.ok) {
        const meta = (await repoRes.json()) as {
          description?: string | null;
          stargazers_count?: number;
          language?: string | null;
          default_branch?: string;
          topics?: string[];
        };
        if (meta.description) description = meta.description;
        if (typeof meta.stargazers_count === 'number') stars = meta.stargazers_count;
        if (typeof meta.language === 'string') language = meta.language;
        if (meta.default_branch) defaultBranch = meta.default_branch;
        if (Array.isArray(meta.topics)) topics = meta.topics;
        fetchedLive = true;
      }

      if (contentsRes.ok) {
        const items = (await contentsRes.json()) as Array<{ name?: string }>;
        if (Array.isArray(items)) {
          fileNames = items
            .map((entry) => entry.name)
            .filter((name): name is string => typeof name === 'string');
        }
      }
    } catch {
      // Graceful offline / rate-limit fallback
    } finally {
      clearTimeout(timeout);
    }

    const dirSlug = toSafeDirSlug(owner, repo);
    const detected = detectGithubStack({
      fileNames,
      language,
      topics,
      repoUrl,
      dirSlug
    });

    const recipe: InstallRecipe = {
      sourceType: 'github-repo',
      sourceRef: fullName,
      repoUrl,
      detectedStack: detected.detectedStack,
      installCommands: detected.installCommands,
      launchCommand: detected.launchCommand
    };

    return {
      owner,
      repo,
      fullName,
      repoUrl,
      description,
      stars,
      language,
      defaultBranch,
      topics,
      detectedStack: detected.detectedStack,
      suggestedTitle: toTitleCaseSlug(repo),
      suggestedCategory: detected.suggestedCategory,
      suggestedComputeTier: detected.suggestedComputeTier,
      fetchedLive,
      recipe
    };
  }

  async installApp(req: InstallAppRequest): Promise<ExtendedInstallResult> {
    const profile = req.kidId
      ? this.store.getProfile(req.kidId)
      : this.store.getParentProfile();

    if (!profile) {
      throw new Error(`Profile "${req.kidId}" not found`);
    }

    const isParentInitiated = Boolean(req.isParentInitiated || profile.ageTier === 'parent');
    const now = new Date().toISOString();
    const storeId = (req.storeAppId || req.curatedAppId || '').trim();

    let sourceType: InstallSourceType;
    let sourceRef: string;
    let computeTier: ComputeTier;
    let curatedApp: CatalogItem | undefined;
    let appCandidate: CatalogItem;

    if (storeId) {
      const found = findStoreApp(storeId);
      if (!found) {
        throw new Error(`Curated store app "${storeId}" not found`);
      }
      curatedApp = found;
      sourceType = found.sourceType ?? found.installRecipe?.sourceType ?? 'flatpak';
      sourceRef = found.installRecipe?.sourceRef ?? found.webAppUrl ?? found.id;
      computeTier = req.computeTier ?? found.computeTier;

      appCandidate = {
        ...found,
        isCustomInstalled: true,
        installRecipe: found.installRecipe
          ? {
              ...found.installRecipe,
              installCommands: [...found.installRecipe.installCommands],
              installedAt: now,
              installedBy: profile.name
            }
          : undefined
      };
    } else {
      if (!req.sourceType || !req.sourceRef || !req.sourceRef.trim()) {
        throw new Error('Either storeAppId or (sourceType + sourceRef) is required');
      }

      sourceType = req.sourceType;
      let normalizedRef = req.sourceRef.trim();

      if (sourceType === 'github-repo') {
        const slugInfo = normalizeGithubSlug(normalizedRef);
        if (slugInfo) {
          normalizedRef = slugInfo.fullName;
        }
      }

      sourceRef = normalizedRef;
      curatedApp = findStoreAppBySource(sourceType, sourceRef);
      computeTier =
        req.computeTier ??
        curatedApp?.computeTier ??
        this.defaultComputeTierForSource(sourceType);

      // Run hard security & policy validation BEFORE any external inspection!
      const preCheck = evaluateInstallPolicy({
        profile,
        sourceType,
        sourceRef,
        computeTier,
        isParentInitiated,
        curatedApp
      });

      if (!preCheck.allowed && !preCheck.requiresParentApproval) {
        this.store.addActivity({
          kidId: profile.id,
          kidName: profile.name,
          kind: 'safety-guard',
          summary: `Blocked unsafe install attempt (${sourceType}: ${sourceRef.slice(0, 80)})`,
          flagged: true
        });
        return {
          installed: false,
          status: 'blocked',
          safety: preCheck,
          message: preCheck.kidFriendlyMessage || preCheck.reason || 'Install blocked by safety policy.'
        };
      }

      appCandidate = await this.buildDynamicCatalogItem({
        req,
        sourceType,
        sourceRef,
        computeTier,
        curatedApp,
        installedBy: profile.name,
        installedAt: now
      });
    }

    const safety = evaluateInstallPolicy({
      profile,
      sourceType,
      sourceRef,
      computeTier: appCandidate.computeTier,
      isParentInitiated,
      curatedApp
    });

    if (!safety.allowed) {
      if (safety.requiresParentApproval) {
        const approvalRequest = this.store.createApprovalRequest({
          kidId: profile.id,
          kidName: profile.name,
          appId: appCandidate.id,
          appTitle: appCandidate.title,
          computeTier: appCandidate.computeTier,
          requestedReason: `${profile.name} requested to install ${appCandidate.title} (${sourceType}: ${sourceRef}).`,
          kind: 'install',
          installRequest: {
            storeAppId: storeId || undefined,
            sourceType,
            sourceRef,
            title: appCandidate.title,
            tagline: appCandidate.tagline,
            category: appCandidate.category,
            computeTier: appCandidate.computeTier,
            minAgeTier: appCandidate.minAgeTier,
            launchCommand: appCandidate.installRecipe?.launchCommand,
            accentColor: appCandidate.accentColor,
            kidId: profile.id
          }
        });

        return {
          installed: false,
          approvalRequired: true,
          status: 'pending-approval',
          approvalRequest,
          safety,
          message:
            safety.kidFriendlyMessage ||
            `${appCandidate.title} needs a quick thumbs-up from a parent before installing!`
        };
      }

      this.store.addActivity({
        kidId: profile.id,
        kidName: profile.name,
        kind: 'safety-guard',
        summary: `Blocked install of ${appCandidate.title} (${safety.reason || 'policy'})`,
        flagged: true
      });
      return {
        installed: false,
        status: 'blocked',
        safety,
        message: safety.kidFriendlyMessage || safety.reason || 'Install blocked by safety policy.'
      };
    }

    const saved = this.store.addInstalledApp(appCandidate);
    if (profile.ageTier !== 'parent') {
      this.store.approveAppForKid(profile.id, saved.id);
    }
    this.store.addActivity({
      kidId: profile.id,
      kidName: profile.name,
      kind: 'app-install',
      summary: `Installed ${saved.title} (${sourceType}: ${sourceRef})`,
      computeTier: saved.computeTier
    });

    return {
      installed: true,
      status: 'installed',
      app: saved,
      safety,
      message: `${saved.title} is installed and ready on your PepperAi console!`
    };
  }

  private defaultComputeTierForSource(sourceType: InstallSourceType): ComputeTier {
    switch (sourceType) {
      case 'web-app':
        return 'tier0-local';
      case 'winget':
        return 'tier2-windows-gpu';
      case 'steam':
      case 'prism-minecraft':
        return 'tier2-linux-gpu';
      case 'github-repo':
      case 'flatpak':
      case 'apt':
      default:
        return 'tier1-linux-cpu';
    }
  }

  private async buildDynamicCatalogItem(params: {
    req: InstallAppRequest;
    sourceType: InstallSourceType;
    sourceRef: string;
    computeTier: ComputeTier;
    curatedApp?: CatalogItem;
    installedBy: string;
    installedAt: string;
  }): Promise<CatalogItem> {
    const { req, sourceType, sourceRef, computeTier, curatedApp, installedBy, installedAt } = params;

    if (curatedApp && !req.title && !req.launchCommand) {
      return {
        ...curatedApp,
        isCustomInstalled: true,
        installRecipe: curatedApp.installRecipe
          ? {
              ...curatedApp.installRecipe,
              installCommands: [...curatedApp.installRecipe.installCommands],
              installedAt,
              installedBy
            }
          : undefined
      };
    }

    if (sourceType === 'github-repo') {
      const inspection = await this.inspectGithubRepo(sourceRef);
      const effectiveTier = req.computeTier ?? inspection.suggestedComputeTier;
      const tier = tierDefaults(effectiveTier);
      const title = req.title?.trim() || inspection.suggestedTitle;
      const launchCommand = req.launchCommand?.trim() || inspection.recipe.launchCommand;

      return {
        id: toSafeId('gh', inspection.fullName),
        title,
        tagline: req.tagline?.trim() || inspection.description,
        category: req.category ?? inspection.suggestedCategory,
        computeTier: effectiveTier,
        guestOs: tier.guestOs,
        streamProtocol: tier.streamProtocol,
        minAgeTier: req.minAgeTier ?? 'builder',
        requiresParentApproval: false,
        estimatedCostPerHourUsd: tier.estimatedCostPerHourUsd,
        requiredModules: tier.requiredModules,
        accentColor: req.accentColor || '#6366F1',
        badgeLabel: `GitHub • ${inspection.detectedStack}`,
        controllerSupport: 'partial',
        vmImage: tier.vmImage,
        warmupTopic: inspection.suggestedCategory === 'play' ? 'gaming' : 'coding',
        keywords: Array.from(
          new Set([
            inspection.owner.toLowerCase(),
            inspection.repo.toLowerCase(),
            inspection.fullName.toLowerCase(),
            inspection.detectedStack.toLowerCase(),
            ...title.toLowerCase().split(/\s+/)
          ])
        ),
        isCustomInstalled: true,
        sourceType: 'github-repo',
        installRecipe: {
          ...inspection.recipe,
          launchCommand,
          installedAt,
          installedBy
        }
      };
    }

    const tier = tierDefaults(computeTier);

    if (sourceType === 'web-app') {
      let hostLabel = 'Web App';
      try {
        hostLabel = new URL(sourceRef).hostname.replace(/^www\./, '');
      } catch {
        // validated earlier
      }
      const title = req.title?.trim() || toTitleCaseSlug(hostLabel.split('.')[0] || hostLabel);
      return {
        id: toSafeId('web', `${hostLabel}-${title}`),
        title,
        tagline: req.tagline?.trim() || `Instant browser web app from ${hostLabel} — $0/hr`,
        category: req.category ?? 'explore',
        computeTier: 'tier0-local',
        guestOs: 'none',
        streamProtocol: 'local-ram',
        minAgeTier: req.minAgeTier ?? 'explorer',
        requiresParentApproval: false,
        estimatedCostPerHourUsd: 0,
        requiredModules: ['theme-kid-pack', 'pepper-voice-pack'],
        accentColor: req.accentColor || '#0EA5A4',
        badgeLabel: 'Instant Web App • Free',
        controllerSupport: 'voice-and-touch',
        warmupTopic: 'coding',
        keywords: Array.from(new Set([hostLabel.toLowerCase(), ...title.toLowerCase().split(/\s+/)])),
        isCustomInstalled: true,
        sourceType: 'web-app',
        webAppUrl: sourceRef,
        installRecipe: {
          sourceType: 'web-app',
          sourceRef,
          webUrl: sourceRef,
          detectedStack: 'web-app',
          installCommands: [],
          installedAt,
          installedBy
        }
      };
    }

    if (sourceType === 'steam') {
      const urlMatch = sourceRef.match(/\/app\/(\d{1,10})/);
      const steamAppId = urlMatch ? urlMatch[1] : /^\d{1,10}$/.test(sourceRef) ? sourceRef : undefined;
      const isClient = sourceRef === 'steam-client';
      const title =
        req.title?.trim() ||
        (isClient ? 'Steam Big Picture' : `Steam Game #${steamAppId || sourceRef}`);
      const installCommands = isClient
        ? ['flatpak install -y flathub com.valvesoftware.Steam']
        : [`steam steam://install/${steamAppId}`];
      const launchCommand =
        req.launchCommand?.trim() ||
        (isClient
          ? 'flatpak run com.valvesoftware.Steam -bigpicture'
          : `steam -bigpicture steam://rungameid/${steamAppId}`);

      return {
        id: toSafeId('steam', steamAppId || sourceRef),
        title,
        tagline:
          req.tagline?.trim() ||
          `Streamed Steam PC game (${steamAppId ? `AppID ${steamAppId}` : 'Big Picture'}) via Cloud GPU.`,
        category: req.category ?? 'play',
        computeTier,
        guestOs: tier.guestOs,
        streamProtocol: tier.streamProtocol,
        minAgeTier: req.minAgeTier ?? 'builder',
        requiresParentApproval: false,
        estimatedCostPerHourUsd: tier.estimatedCostPerHourUsd,
        requiredModules: tier.requiredModules,
        accentColor: req.accentColor || '#1B2838',
        badgeLabel: steamAppId ? `Steam ${steamAppId} • GPU` : 'Steam • Cloud GPU',
        controllerSupport: 'full',
        vmImage: tier.vmImage,
        warmupTopic: 'gaming',
        keywords: Array.from(
          new Set(['steam', ...(steamAppId ? [steamAppId] : []), ...title.toLowerCase().split(/\s+/)])
        ),
        isCustomInstalled: true,
        sourceType: 'steam',
        installRecipe: {
          sourceType: 'steam',
          sourceRef: steamAppId || sourceRef,
          steamAppId,
          detectedStack: 'steam',
          installCommands,
          launchCommand,
          installedAt,
          installedBy
        }
      };
    }

    if (sourceType === 'flatpak' || sourceType === 'prism-minecraft') {
      const lastSegment = sourceRef.split('.').pop() || sourceRef;
      const title = req.title?.trim() || toTitleCaseSlug(lastSegment);
      return {
        id: toSafeId(sourceType === 'prism-minecraft' ? 'prism' : 'flatpak', sourceRef),
        title,
        tagline: req.tagline?.trim() || `Flathub application (${sourceRef}) hydrated on Cloud Linux VM.`,
        category: req.category ?? (sourceType === 'prism-minecraft' ? 'play' : 'create'),
        computeTier,
        guestOs: tier.guestOs,
        streamProtocol: tier.streamProtocol,
        minAgeTier: req.minAgeTier ?? 'builder',
        requiresParentApproval: false,
        estimatedCostPerHourUsd: tier.estimatedCostPerHourUsd,
        requiredModules: tier.requiredModules,
        accentColor: req.accentColor || '#3B82F6',
        badgeLabel: sourceType === 'prism-minecraft' ? 'Prism • Linux GPU' : 'Flatpak • Linux VM',
        controllerSupport: sourceType === 'prism-minecraft' ? 'full' : 'partial',
        vmImage: tier.vmImage,
        warmupTopic: sourceType === 'prism-minecraft' ? 'minecraft' : 'coding',
        keywords: Array.from(
          new Set([sourceType, sourceRef.toLowerCase(), lastSegment.toLowerCase(), ...title.toLowerCase().split(/\s+/)])
        ),
        isCustomInstalled: true,
        sourceType,
        installRecipe: {
          sourceType,
          sourceRef,
          packageId: sourceRef,
          detectedStack: 'flatpak',
          installCommands: [`flatpak install -y flathub ${sourceRef}`],
          launchCommand: req.launchCommand?.trim() || `flatpak run ${sourceRef}`,
          installedAt,
          installedBy
        }
      };
    }

    if (sourceType === 'apt') {
      const title = req.title?.trim() || toTitleCaseSlug(sourceRef);
      return {
        id: toSafeId('apt', sourceRef),
        title,
        tagline: req.tagline?.trim() || `Ubuntu APT package (${sourceRef}) running on Linux Cloud VM.`,
        category: req.category ?? 'create',
        computeTier,
        guestOs: tier.guestOs,
        streamProtocol: tier.streamProtocol,
        minAgeTier: req.minAgeTier ?? 'builder',
        requiresParentApproval: false,
        estimatedCostPerHourUsd: tier.estimatedCostPerHourUsd,
        requiredModules: tier.requiredModules,
        accentColor: req.accentColor || '#E95420',
        badgeLabel: 'APT • Linux CPU',
        controllerSupport: 'partial',
        vmImage: tier.vmImage,
        warmupTopic: 'coding',
        keywords: Array.from(new Set(['apt', sourceRef.toLowerCase(), ...title.toLowerCase().split(/\s+/)])),
        isCustomInstalled: true,
        sourceType: 'apt',
        installRecipe: {
          sourceType: 'apt',
          sourceRef,
          packageId: sourceRef,
          detectedStack: 'apt',
          installCommands: [`apt-get update && apt-get install -y ${sourceRef}`],
          launchCommand: req.launchCommand?.trim() || sourceRef,
          installedAt,
          installedBy
        }
      };
    }

    // winget
    const lastPart = sourceRef.split('.').pop() || sourceRef;
    const title = req.title?.trim() || toTitleCaseSlug(lastPart);
    return {
      id: toSafeId('winget', sourceRef),
      title,
      tagline: req.tagline?.trim() || `Windows package (${sourceRef}) via Winget on Windows GPU VM.`,
      category: req.category ?? 'play',
      computeTier,
      guestOs: tier.guestOs,
      streamProtocol: tier.streamProtocol,
      minAgeTier: req.minAgeTier ?? 'builder',
      requiresParentApproval: false,
      estimatedCostPerHourUsd: tier.estimatedCostPerHourUsd,
      requiredModules: tier.requiredModules,
      accentColor: req.accentColor || '#0284C7',
      badgeLabel: 'Winget • Windows GPU',
      controllerSupport: 'full',
      warmupTopic: 'gaming',
      keywords: Array.from(
        new Set(['winget', sourceRef.toLowerCase(), lastPart.toLowerCase(), ...title.toLowerCase().split(/\s+/)])
      ),
      isCustomInstalled: true,
      sourceType: 'winget',
      installRecipe: {
        sourceType: 'winget',
        sourceRef,
        packageId: sourceRef,
        detectedStack: 'winget',
        installCommands: [
          `winget install --id ${sourceRef} --silent --accept-package-agreements --accept-source-agreements`
        ],
        launchCommand: req.launchCommand?.trim() || lastPart,
        installedAt,
        installedBy
      }
    };
  }
}
