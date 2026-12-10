import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type Request, type Response } from 'express';
import cors from 'cors';
import {
  AI_PROVIDER_LIST,
  AI_PROVIDER_META,
  BRANDING_THEME_PRESETS,
  CLOUD_PROVIDER_META,
  CURATED_STORE_APPS,
  THIN_CLIENT_MODULES,
  detectProviderFromApiKey,
  evaluateLaunchPolicy,
  findCatalogItem,
  isCloudProviderId,
  maskApiKey,
  type AiProviderId,
  type BootManifest,
  type CloudProviderUpdateRequest,
  type KidProfileUpdateRequest,
  type PinSymbol,
  type VaultEntryKind
} from '@pepperai/shared';
import { HouseholdStore, isAiProviderId, type BrandingUpdateInput } from './store.js';
import { SecretsStore } from './secrets.js';
import { VmBroker } from './providers/broker.js';
import { PepperAiEngine } from './ai/pepper-engine.js';
import { AppInstallerService, type InstallAppRequest } from './installer/installer.js';

export interface ControlPlaneApp {
  app: Express;
  store: HouseholdStore;
  secrets: SecretsStore;
  broker: VmBroker;
  installer: AppInstallerService;
  pepper: PepperAiEngine;
}

const VALID_VAULT_KINDS: VaultEntryKind[] = ['portal-login', 'api-key', 'note'];

const BOOT_ASSET_FILES = [
  'stage1-harness.squashfs',
  'stage1-gui.squashfs',
  'vmlinuz-pepper',
  'initramfs-stage1.img',
  'pepper-seed-80tj-x86_64.img.gz',
  'pepper-full-80tj-x86_64.img.gz',
  'pepper-ipxe.iso',
  'pepper-ipxe.efi',
  'SHA256SUMS.txt'
] as const;

export function createControlPlaneApp(options?: {
  persistPath?: string;
  secretsPath?: string;
  publicUrl?: string;
  staticUiDir?: string;
  osAssetsDir?: string;
  osCdnUrl?: string;
}): ControlPlaneApp {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    res.on('finish', () => {
      if (req.path.startsWith('/api')) {
        console.log(`[API] ${req.method} ${req.originalUrl} -> ${res.statusCode}`);
      }
    });
    next();
  });

  const derivedSecretsPath =
    options?.secretsPath ??
    (options?.persistPath ? path.join(path.dirname(options.persistPath), 'secrets.json') : undefined);
  const secrets = new SecretsStore(derivedSecretsPath);
  const store = new HouseholdStore(options?.persistPath, secrets);
  const broker = new VmBroker(store);
  const installer = new AppInstallerService(store);
  const pepper = new PepperAiEngine(store, broker, installer);
  const publicUrl = (options?.publicUrl || process.env.PEPPER_PUBLIC_URL || 'http://localhost:4321').replace(/\/$/, '');
  const osAssetsDir = options?.osAssetsDir || process.env.PEPPER_OS_ASSETS_DIR;
  const rawCdn = (options?.osCdnUrl ?? process.env.PEPPER_OS_CDN_URL ?? '').trim().replace(/\/$/, '');
  const osCdnUrl = rawCdn && /^https?:\/\//i.test(rawCdn) ? rawCdn : '';

  function resolveOsAsset(filename: string): string | null {
    if (!osAssetsDir) return null;
    const candidate = path.join(osAssetsDir, filename);
    return fs.existsSync(candidate) ? candidate : null;
  }

  function fileSha256AndMb(filePath: string): { sha256: string; sizeMb: number } {
    const buf = fs.readFileSync(filePath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const sizeMb = Number((buf.byteLength / (1024 * 1024)).toFixed(2));
    return { sha256, sizeMb };
  }

  function buildModulePayload(modId: string, version: string): { payload: Buffer; sha256: string } {
    const realFile = resolveOsAsset(`modules/${modId}.bundle`);
    const payload = realFile
      ? fs.readFileSync(realFile)
      : Buffer.from(`PEPPERAI_MODULE_BUNDLE:${modId}:${version}`, 'utf-8');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    return { payload, sha256 };
  }

  function requireVaultAuth(req: Request, res: Response): string | null {
    const token = req.get('X-Pepper-Vault-Token') || req.get('x-pepper-vault-token');
    if (!token || !secrets.verifyVaultToken(token)) {
      res.status(401).json({
        error: 'Parent vault is locked or session expired. Unlock with your parent username and password.'
      });
      return null;
    }
    return token;
  }

  function buildBootManifest(req: Request, routePrefix: '/api/v1/boot' | '/api/v1/os'): BootManifest {
    const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId : 'dev-living-room';
    store.touchDevice(deviceId);

    const requestBase = `${req.protocol}://${req.get('host') || new URL(publicUrl).host}`;
    const stage1File = resolveOsAsset('stage1-harness.squashfs');
    const stage1Meta = stage1File
      ? fileSha256AndMb(stage1File)
      : {
          sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
          sizeMb: 5.5
        };

    const guiFile = resolveOsAsset('stage1-gui.squashfs');
    const guiMeta = guiFile ? fileSha256AndMb(guiFile) : null;

    return {
      version: '0.3.1',
      channel: 'stable',
      generatedAt: new Date().toISOString(),
      controlPlaneUrl: requestBase,
      stage0: {
        ipxeVersion: '1.21.1-pepper',
        pepperSeedVersion: '0.3.1-alpine-80tj-wifi',
        ipxeScriptUrl: `${requestBase}${routePrefix}/pepper.ipxe`
      },
      stage1: {
        kernelUrl:
          resolveOsAsset('vmlinuz-pepper') || !osCdnUrl
            ? `${requestBase}${routePrefix}/vmlinuz-pepper`
            : `${osCdnUrl}/vmlinuz-pepper`,
        initramfsUrl:
          resolveOsAsset('initramfs-stage1.img') || !osCdnUrl
            ? `${requestBase}${routePrefix}/initramfs-stage1.img`
            : `${osCdnUrl}/initramfs-stage1.img`,
        harnessSquashfsUrl:
          stage1File || !osCdnUrl
            ? `${requestBase}${routePrefix}/stage1-harness.squashfs`
            : `${osCdnUrl}/stage1-harness.squashfs`,
        harnessSizeMb: stage1Meta.sizeMb,
        harnessSha256: stage1File ? stage1Meta.sha256 : '',
        ...(guiMeta
          ? {
              guiSquashfsUrl: `${requestBase}${routePrefix}/stage1-gui.squashfs`,
              guiSizeMb: guiMeta.sizeMb,
              guiSha256: guiMeta.sha256
            }
          : osCdnUrl
            ? {
                guiSquashfsUrl: `${osCdnUrl}/stage1-gui.squashfs`,
                guiSizeMb: 292.4,
                guiSha256: ''
              }
            : {})
      },
      modulesCatalogUrl: `${requestBase}/api/v1/modules/manifest`
    };
  }

  // =========================================================================
  // 1. Health, Bootstrap & Stage 0/1 Netboot Manifests + Binary Assets
  // =========================================================================
  app.get('/api/v1/health', (_req, res) => {
    res.json({
      status: 'online',
      service: 'pepperai-control-plane',
      version: '0.3.0',
      timestamp: new Date().toISOString()
    });
  });

  app.get('/api/v1/bootstrap', (req, res) => {
    const kidId = typeof req.query.kidId === 'string' ? req.query.kidId : undefined;
    const profile = kidId ? store.getProfile(kidId) : undefined;
    const household = store.getState();
    const allCatalog = store.getAllCatalogItems();
    const activeProvider = household.aiProviders.activeProvider;

    const safeHousehold = {
      ...household,
      profiles: household.profiles.map(({ pin: _pin, ...publicProfile }) => publicProfile)
    };

    res.json({
      household: safeHousehold,
      branding: household.branding,
      brandingThemePresets: BRANDING_THEME_PRESETS,
      cloudProviders: household.cloudProviders,
      cloudProvidersMeta: CLOUD_PROVIDER_META,
      catalog: allCatalog.map((item) => ({
        ...item,
        policy: profile
          ? evaluateLaunchPolicy({
              profile,
              app: item,
              monthlySpendUsd: household.monthlySpendUsd,
              monthlyBudgetCapUsd: household.monthlyBudgetCapUsd
            })
          : { allowed: true }
      })),
      storeCatalog: CURATED_STORE_APPS,
      installedApps: household.installedApps,
      aiProviders: household.aiProviders,
      activeProviderMeta: AI_PROVIDER_META[activeProvider],
      aiProvidersList: AI_PROVIDER_LIST,
      miniBrowserBookmarks: household.miniBrowserBookmarks,
      vaultConfigured: household.vaultConfigured
    });
  });

  app.get('/api/v1/boot/manifest', (req, res) => {
    res.json(buildBootManifest(req, '/api/v1/boot'));
  });

  app.get('/api/v1/os/manifest', (req, res) => {
    res.json(buildBootManifest(req, '/api/v1/os'));
  });

  const handleIpxeScript = (req: Request, res: Response, prefix: '/api/v1/boot' | '/api/v1/os') => {
    const requestBase = `${req.protocol}://${req.get('host') || new URL(publicUrl).host}`;
    res.type('text/plain').send(
      [
        '#!ipxe',
        `set base_url ${requestBase}${prefix}`,
        'echo [PepperAi] Online! Streaming Stage 1 Pepper AI Harness into RAM...',
        `kernel \${base_url}/vmlinuz-pepper initrd=initramfs-stage1.img quiet splash pepper.control_plane=${requestBase} pepper.mode=ipxe-ethernet`,
        'initrd ${base_url}/initramfs-stage1.img',
        'boot'
      ].join('\n')
    );
  };

  app.get('/api/v1/boot/pepper.ipxe', (req, res) => handleIpxeScript(req, res, '/api/v1/boot'));
  app.get('/api/v1/os/pepper.ipxe', (req, res) => handleIpxeScript(req, res, '/api/v1/os'));

  // Stream real built Stage 0/1 OS binaries (or redirect to Cloudflare R2 / GitHub Releases CDN)
  for (const assetName of BOOT_ASSET_FILES) {
    const serveAsset = (_req: Request, res: Response) => {
      const filePath = resolveOsAsset(assetName);
      if (!filePath) {
        if (osCdnUrl) {
          res.redirect(302, `${osCdnUrl}/${assetName}`);
          return;
        }
        res.status(404).json({
          error: `Boot asset ${assetName} not built locally. Set PEPPER_OS_CDN_URL or download from GitHub Releases.`
        });
        return;
      }
      res.sendFile(filePath);
    };
    app.get(`/api/v1/boot/${assetName}`, serveAsset);
    app.get(`/api/v1/os/${assetName}`, serveAsset);
  }

  app.get('/api/v1/modules/manifest', (req, res) => {
    const requestBase = `${req.protocol}://${req.get('host') || new URL(publicUrl).host}`;
    res.json({
      generatedAt: new Date().toISOString(),
      modules: THIN_CLIENT_MODULES.map((m) => {
        const { sha256 } = buildModulePayload(m.id, m.version);
        return {
          ...m,
          sha256,
          downloadUrl: `${requestBase}${m.downloadPath}`
        };
      })
    });
  });

  app.get('/api/v1/modules/bundle/:moduleId', (req, res) => {
    const id = req.params.moduleId.replace(/\.(tar\.zst|squashfs)$/, '');
    const mod = THIN_CLIENT_MODULES.find((m) => m.id === id);
    if (!mod) {
      res.status(404).json({ error: 'Module not found' });
      return;
    }
    const { payload, sha256 } = buildModulePayload(mod.id, mod.version);
    res.setHeader('X-Pepper-Module-Id', mod.id);
    res.setHeader('X-Pepper-Sha256', sha256);
    res.type('application/octet-stream').send(payload);
  });

  // =========================================================================
  // 2. Straight-to-Login Device Handshake & Kid Gamepad PIN Auth
  // =========================================================================
  app.post('/api/v1/auth/device-handshake', (req, res) => {
    const { deviceId = 'dev-living-room', hardwareSummary, bootMode } = req.body || {};
    const device = store.touchDevice(deviceId, hardwareSummary, bootMode);
    const household = store.getState();

    res.json({
      online: true,
      device,
      branding: household.branding,
      household: {
        id: household.id,
        name: household.name,
        pairingCode: household.pairingCode,
        monthlyBudgetCapUsd: household.monthlyBudgetCapUsd,
        monthlySpendUsd: household.monthlySpendUsd,
        activeAiProvider: household.aiProviders.activeProvider,
        vaultConfigured: household.vaultConfigured,
        branding: household.branding
      },
      activeProviderMeta: AI_PROVIDER_META[household.aiProviders.activeProvider],
      // Safe public roster for straight-to-login avatar tiles (PINs omitted!)
      profiles: household.profiles.map(({ pin: _pin, ...publicProfile }) => publicProfile)
    });
  });

  app.post('/api/v1/auth/kid-login', (req, res) => {
    const { kidId, pin } = req.body as { kidId?: string; pin?: PinSymbol[] };
    if (!kidId || !Array.isArray(pin)) {
      res.status(400).json({ error: 'kidId and 4-symbol pin are required' });
      return;
    }
    const profile = store.getProfile(kidId);
    if (!profile) {
      res.status(404).json({ error: 'Profile not found' });
      return;
    }
    const matches =
      profile.pin.length === pin.length && profile.pin.every((sym, idx) => sym === pin[idx]);

    if (!matches) {
      res.status(401).json({
        error: 'Oops! That symbol combo did not match—try again!',
        hint: profile.pin.join(' -> ')
      });
      return;
    }

    store.addActivity({
      kidId: profile.id,
      kidName: profile.name,
      kind: 'login',
      summary: `${profile.name} signed in via 4-symbol console PIN.`
    });

    const { pin: _hidden, ...publicProfile } = profile;
    const household = store.getState();
    const allCatalog = store.getAllCatalogItems();

    res.json({
      authenticated: true,
      sessionToken: `pepper_tok_${crypto.randomBytes(8).toString('hex')}`,
      profile: publicProfile,
      catalog: allCatalog.map((item) => ({
        ...item,
        policy: evaluateLaunchPolicy({
          profile,
          app: item,
          monthlySpendUsd: household.monthlySpendUsd,
          monthlyBudgetCapUsd: household.monthlyBudgetCapUsd
        })
      }))
    });
  });

  // =========================================================================
  // 3. Catalog, Pepper AI Harness & On-Demand Session Launch / SSE Stream
  // =========================================================================
  app.get('/api/v1/catalog', (req, res) => {
    const kidId = typeof req.query.kidId === 'string' ? req.query.kidId : undefined;
    const profile = kidId ? store.getProfile(kidId) : undefined;
    const household = store.getState();
    const allCatalog = store.getAllCatalogItems();

    res.json({
      items: allCatalog.map((item) => ({
        ...item,
        policy: profile
          ? evaluateLaunchPolicy({
              profile,
              app: item,
              monthlySpendUsd: household.monthlySpendUsd,
              monthlyBudgetCapUsd: household.monthlyBudgetCapUsd
            })
          : { allowed: true }
      }))
    });
  });

  app.post('/api/v1/pepper/ask', async (req, res) => {
    const { kidId, prompt, autoLaunch, inGameContext } = req.body || {};
    if (!kidId || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'kidId and prompt are required' });
      return;
    }
    const result = await pepper.ask({
      kidId,
      prompt: prompt.trim(),
      autoLaunch,
      inGameContext
    });
    res.json(result);
  });

  app.post('/api/v1/sessions/launch', async (req, res) => {
    const { kidId, appId } = req.body || {};
    const household = store.getState();
    const profile = store.getProfile(kidId);
    const appItem = findCatalogItem(appId, household.installedApps);
    if (!profile || !appItem) {
      res.status(404).json({ error: 'Profile or catalog app not found' });
      return;
    }

    const policy = evaluateLaunchPolicy({
      profile,
      app: appItem,
      monthlySpendUsd: household.monthlySpendUsd,
      monthlyBudgetCapUsd: household.monthlyBudgetCapUsd
    });

    if (!policy.allowed) {
      let approvalRequest;
      if (policy.requiresParentApproval) {
        approvalRequest = store.createApprovalRequest({
          kidId: profile.id,
          kidName: profile.name,
          appId: appItem.id,
          appTitle: appItem.title,
          computeTier: appItem.computeTier,
          requestedReason: `${profile.name} tapped ${appItem.title} from the console grid.`,
          kind: 'launch'
        });
      }
      res.status(403).json({
        error: policy.kidFriendlyMessage || policy.reason,
        safety: policy,
        approvalRequest
      });
      return;
    }

    const session = await broker.startSession(profile, appItem);
    res.status(201).json({ session });
  });

  app.get('/api/v1/sessions/:sessionId', (req, res) => {
    const session = store.getSession(req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json({ session });
  });

  // Real-time Server-Sent Events (SSE) for on-demand loading file transfer + VM hydration progress
  app.get('/api/v1/sessions/:sessionId/events', (req, res) => {
    const session = store.getSession(req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    send(session);

    const listener = (updated: unknown) => send(updated);
    broker.on(`session:${session.id}`, listener);

    req.on('close', () => {
      broker.off(`session:${session.id}`, listener);
    });
  });

  app.post('/api/v1/sessions/:sessionId/suspend', async (req, res) => {
    const updated = await broker.endSession(req.params.sessionId, 'suspended');
    if (!updated) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json({ session: updated });
  });

  app.get('/api/v1/sessions/:sessionId/wireguard', (req, res) => {
    const tunnel = broker.getWireGuardTunnel(req.params.sessionId);
    if (!tunnel) {
      res.status(404).json({ error: 'No WireGuard tunnel associated with this session' });
      return;
    }
    res.json({
      sessionId: tunnel.sessionId,
      clientAddress: tunnel.clientAddress,
      vmAddress: tunnel.vmAddress,
      relayEndpoint: tunnel.relayEndpoint,
      clientPublicKey: tunnel.clientPublicKey,
      vmPublicKey: tunnel.vmPublicKey,
      clientConfig: tunnel.clientConfig
    });
  });

  app.get('/api/v1/sessions/:sessionId/launch-payload', (req, res) => {
    const payload = broker.buildLaunchPayload(req.params.sessionId);
    if (!payload) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json(payload);
  });

  app.post('/api/v1/sessions/:sessionId/terminate', async (req, res) => {
    const updated = await broker.endSession(req.params.sessionId, 'ended');
    if (!updated) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json({ session: updated });
  });

  // =========================================================================
  // 4. Dynamic App, Game & GitHub Repo Store / Installer Routes
  // =========================================================================
  app.get('/api/v1/store', (_req, res) => {
    res.json(installer.getStoreCatalog());
  });

  app.post('/api/v1/store/inspect-github', async (req, res) => {
    const repoInput =
      typeof req.body?.repo === 'string'
        ? req.body.repo
        : typeof req.body?.url === 'string'
          ? req.body.url
          : '';
    if (!repoInput.trim()) {
      res.status(400).json({ error: 'repo (owner/repo or https://github.com/owner/repo) is required' });
      return;
    }
    try {
      const inspection = await installer.inspectGithubRepo(repoInput);
      res.json({ inspection });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to inspect GitHub repository'
      });
    }
  });

  app.post('/api/v1/store/install', async (req, res) => {
    try {
      const payload = (req.body || {}) as InstallAppRequest;
      const result = await installer.installApp(payload);
      if (result.status === 'installed') {
        res.status(201).json(result);
        return;
      }
      if (result.status === 'pending-approval') {
        res.status(202).json(result);
        return;
      }
      res.status(403).json({
        error: result.message,
        ...result
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid install request'
      });
    }
  });

  app.delete('/api/v1/store/installed/:appId', (req, res) => {
    const removed = store.removeInstalledApp(req.params.appId);
    if (!removed) {
      res.status(404).json({ error: 'Installed app not found' });
      return;
    }
    res.json({
      removed: true,
      appId: req.params.appId,
      installedApps: store.getState().installedApps
    });
  });

  // =========================================================================
  // 5. Multi-AI Provider & ChatGPT Subscription Account Routes
  // =========================================================================
  app.get('/api/v1/ai/providers', (_req, res) => {
    const aiState = store.getAiProvidersState();
    res.json({
      state: aiState,
      activeProvider: aiState.activeProvider,
      activeProviderMeta: AI_PROVIDER_META[aiState.activeProvider],
      providers: AI_PROVIDER_LIST
    });
  });

  app.put('/api/v1/ai/providers/:providerId', (req, res) => {
    const providerId = req.params.providerId;
    if (!isAiProviderId(providerId)) {
      res.status(400).json({ error: `Unknown AI provider "${providerId}"` });
      return;
    }
    const { apiKey, clearApiKey, model, baseUrl, accountConnected, accountEmail, setActive } =
      (req.body || {}) as {
        apiKey?: string;
        clearApiKey?: boolean;
        model?: string;
        baseUrl?: string;
        accountConnected?: boolean;
        accountEmail?: string;
        setActive?: boolean;
      };

    if (typeof baseUrl === 'string' && baseUrl.trim()) {
      try {
        const parsed = new URL(baseUrl.trim());
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          res.status(400).json({ error: 'Base URL must use https:// or http://' });
          return;
        }
      } catch {
        res.status(400).json({ error: 'Invalid baseUrl format' });
        return;
      }
    }

    const aiState = store.updateAiProvider(providerId, {
      apiKey,
      clearApiKey,
      model,
      baseUrl,
      accountConnected,
      accountEmail,
      setActive
    });

    res.json({
      state: aiState,
      provider: aiState.providers[providerId],
      activeProvider: aiState.activeProvider,
      activeProviderMeta: AI_PROVIDER_META[aiState.activeProvider]
    });
  });

  app.post('/api/v1/ai/providers/active', (req, res) => {
    const providerId = req.body?.providerId;
    if (!isAiProviderId(providerId)) {
      res.status(400).json({ error: 'Valid providerId is required' });
      return;
    }
    const aiState = store.setActiveAiProvider(providerId);
    res.json({
      state: aiState,
      activeProvider: aiState.activeProvider,
      activeProviderMeta: AI_PROVIDER_META[aiState.activeProvider]
    });
  });

  app.post('/api/v1/ai/providers/:providerId/test', async (req, res) => {
    const providerId = req.params.providerId;
    if (!isAiProviderId(providerId)) {
      res.status(400).json({ error: `Unknown AI provider "${providerId}"` });
      return;
    }
    const result = await pepper.testProviderConnection(providerId);
    res.json({
      ...result,
      state: store.getAiProvidersState()
    });
  });

  app.post('/api/v1/ai/detect-key', (req, res) => {
    const rawKey = String(req.body?.rawKey ?? req.body?.key ?? '').trim();
    if (!rawKey) {
      res.status(400).json({ error: 'rawKey is required' });
      return;
    }

    const detectedProvider = detectProviderFromApiKey(rawKey);
    const saveToProvider = Boolean(req.body?.saveToProvider);
    const setActive = Boolean(req.body?.setActive);
    const explicitProvider = isAiProviderId(req.body?.providerId)
      ? (req.body.providerId as AiProviderId)
      : null;
    const targetProvider = explicitProvider ?? detectedProvider;

    let saved = false;
    let state;
    if (saveToProvider && targetProvider) {
      const openRouterDefaults =
        targetProvider === 'custom' && rawKey.startsWith('sk-or-')
          ? { baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' }
          : {};
      state = store.updateAiProvider(targetProvider, {
        apiKey: rawKey,
        setActive,
        ...openRouterDefaults
      });
      saved = true;
    }

    const providerMeta = detectedProvider ? AI_PROVIDER_META[detectedProvider] : null;
    const message = saved && targetProvider
      ? `Saved ${AI_PROVIDER_META[targetProvider].name} API key${setActive ? ' and set active' : ''}.`
      : providerMeta
        ? `Detected ${providerMeta.name} API key.`
        : 'Could not recognize API key prefix. Choose a provider card to save manually.';

    res.json({
      detectedProvider,
      providerMeta,
      maskedKey: maskApiKey(rawKey),
      saved,
      message,
      ...(state ? { activeProvider: state.activeProvider, state } : {})
    });
  });

  // =========================================================================
  // 6. Mini Browser Bookmarks & Encrypted Parent Password Vault
  // =========================================================================
  app.get('/api/v1/mini-browser/bookmarks', (_req, res) => {
    res.json({ bookmarks: store.getMiniBrowserBookmarks() });
  });

  app.post('/api/v1/mini-browser/bookmarks', (req, res) => {
    const { title, url, category, description, requiresExternalAuthWindow, providerHint } =
      req.body || {};
    try {
      const bookmark = store.addMiniBrowserBookmark({
        title: String(title || ''),
        url: String(url || ''),
        category,
        description: typeof description === 'string' ? description : undefined,
        requiresExternalAuthWindow: Boolean(requiresExternalAuthWindow),
        providerHint
      });
      res.status(201).json({
        bookmark,
        bookmarks: store.getMiniBrowserBookmarks()
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid bookmark payload'
      });
    }
  });

  app.delete('/api/v1/mini-browser/bookmarks/:id', (req, res) => {
    const removed = store.deleteMiniBrowserBookmark(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Bookmark not found' });
      return;
    }
    res.json({
      removed: true,
      id: req.params.id,
      bookmarks: store.getMiniBrowserBookmarks()
    });
  });

  app.get('/api/v1/vault/status', (req, res) => {
    const token = req.get('X-Pepper-Vault-Token') || req.get('x-pepper-vault-token');
    res.json({
      configured: secrets.isVaultConfigured(),
      username: secrets.getVaultUsername(),
      unlocked: secrets.verifyVaultToken(token),
      entryCount: secrets.getVaultEntryCount()
    });
  });

  app.post('/api/v1/vault/setup', (req, res) => {
    const { username, password } = (req.body || {}) as { username?: string; password?: string };
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'username and password are required' });
      return;
    }
    try {
      const session = secrets.setupVault(username, password);
      store.refreshVaultConfigured();
      store.addActivity({
        kidId: 'parent-alex',
        kidName: 'Parent',
        kind: 'vault',
        summary: `Initialized encrypted Parent Password Vault (${session.username}).`
      });
      res.status(201).json({
        configured: true,
        unlocked: true,
        username: session.username,
        vaultToken: session.vaultToken,
        expiresAt: session.expiresAt
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Vault setup failed';
      if (msg === 'VAULT_ALREADY_CONFIGURED') {
        res.status(409).json({
          error: 'Parent vault is already configured. Unlock it with your username and password.'
        });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/v1/vault/unlock', (req, res) => {
    const { username, password } = (req.body || {}) as { username?: string; password?: string };
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'username and password are required' });
      return;
    }
    if (!secrets.isVaultConfigured()) {
      res.status(400).json({ error: 'Parent vault is not set up yet. Call /api/v1/vault/setup first.' });
      return;
    }
    const session = secrets.unlockVault(username, password);
    if (!session) {
      res.status(401).json({ error: 'Invalid parent vault username or password.' });
      return;
    }
    store.addActivity({
      kidId: 'parent-alex',
      kidName: 'Parent',
      kind: 'vault',
      summary: `Unlocked Parent Password Vault (${session.username}).`
    });
    res.json({
      unlocked: true,
      username: session.username,
      vaultToken: session.vaultToken,
      expiresAt: session.expiresAt
    });
  });

  app.get('/api/v1/vault/entries', (req, res) => {
    if (!requireVaultAuth(req, res)) return;
    res.json({ entries: secrets.listVaultEntries() });
  });

  app.post('/api/v1/vault/entries', (req, res) => {
    if (!requireVaultAuth(req, res)) return;
    const body = (req.body || {}) as {
      label?: string;
      kind?: VaultEntryKind;
      portalUrl?: string;
      username?: string;
      providerId?: AiProviderId;
      secret?: string;
      secretValue?: string;
      password?: string;
      notes?: string;
    };
    const kind: VaultEntryKind =
      body.kind && VALID_VAULT_KINDS.includes(body.kind) ? body.kind : 'portal-login';
    const rawSecret =
      typeof body.secret === 'string'
        ? body.secret
        : typeof body.secretValue === 'string'
          ? body.secretValue
          : typeof body.password === 'string'
            ? body.password
            : undefined;

    try {
      const entry = secrets.addVaultEntry({
        label: String(body.label || ''),
        kind,
        portalUrl: typeof body.portalUrl === 'string' ? body.portalUrl : undefined,
        username: typeof body.username === 'string' ? body.username : undefined,
        providerId: isAiProviderId(body.providerId) ? body.providerId : undefined,
        secret: rawSecret,
        notes: typeof body.notes === 'string' ? body.notes : undefined
      });
      store.addActivity({
        kidId: 'parent-alex',
        kidName: 'Parent',
        kind: 'vault',
        summary: `Saved encrypted vault entry "${entry.label}" (${entry.kind}).`
      });
      res.status(201).json({
        entry,
        entries: secrets.listVaultEntries()
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save vault entry'
      });
    }
  });

  app.post('/api/v1/vault/entries/:id/reveal', (req, res) => {
    if (!requireVaultAuth(req, res)) return;
    const revealed = secrets.revealVaultEntry(req.params.id);
    if (!revealed) {
      res.status(404).json({ error: 'Vault entry not found' });
      return;
    }
    res.json({ revealed });
  });

  app.delete('/api/v1/vault/entries/:id', (req, res) => {
    if (!requireVaultAuth(req, res)) return;
    const removed = secrets.deleteVaultEntry(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Vault entry not found' });
      return;
    }
    res.json({
      removed: true,
      id: req.params.id,
      entries: secrets.listVaultEntries()
    });
  });

  // =========================================================================
  // 7. Cloud Providers, Homelab Streaming & Parent Companion Dashboard API
  // =========================================================================
  app.get('/api/v1/providers', async (_req, res) => {
    const gpuCatalog = await broker.gpuai.listGpuTypes();
    res.json({
      liveCloudProvisioning: store.liveCloudProvisioning,
      providers: broker.getProviderSummaries(),
      gpuAiCatalog: gpuCatalog
    });
  });

  app.get('/api/v1/cloud/providers', async (_req, res) => {
    const state = store.getCloudProvidersState();
    const gpuAiCatalog = await broker.gpuai.listGpuTypes();
    res.json({
      state,
      providers: CLOUD_PROVIDER_META,
      gpuAiCatalog
    });
  });

  app.put('/api/v1/cloud/providers/:providerId', (req, res) => {
    const providerId = req.params.providerId;
    if (!isCloudProviderId(providerId)) {
      res.status(400).json({ error: `Unknown cloud provider "${providerId}"` });
      return;
    }

    const body = (req.body || {}) as CloudProviderUpdateRequest;

    if (typeof body.endpoint === 'string' && body.endpoint.trim()) {
      const cleanEndpoint = body.endpoint.trim();
      if (providerId === 'homelab') {
        if (/\s|[\x00-\x1f\x7f]/.test(cleanEndpoint) || /^(?:javascript|data|file|vbscript):/i.test(cleanEndpoint)) {
          res.status(400).json({ error: 'Invalid Homelab Sunshine host or IP address' });
          return;
        }
      } else {
        try {
          const parsed = new URL(cleanEndpoint);
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            res.status(400).json({ error: 'Provider endpoint must use https:// or http://' });
            return;
          }
        } catch {
          res.status(400).json({ error: 'Invalid provider endpoint URL format' });
          return;
        }
      }
    }

    if (typeof body.webrtcUrl === 'string' && body.webrtcUrl.trim()) {
      try {
        const parsed = new URL(body.webrtcUrl.trim());
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          res.status(400).json({ error: 'webrtcUrl must use https:// or http://' });
          return;
        }
      } catch {
        res.status(400).json({ error: 'Invalid webrtcUrl format' });
        return;
      }
    }

    if (
      body.maxPricePerHourUsd !== undefined &&
      (typeof body.maxPricePerHourUsd !== 'number' ||
        !Number.isFinite(body.maxPricePerHourUsd) ||
        body.maxPricePerHourUsd < 0)
    ) {
      res.status(400).json({ error: 'maxPricePerHourUsd must be a non-negative number' });
      return;
    }

    const state = store.updateCloudProvider(providerId, {
      enabled: body.enabled,
      liveMode: body.liveMode,
      credential: body.credential,
      clearCredential: body.clearCredential,
      endpoint: body.endpoint,
      webrtcUrl: body.webrtcUrl,
      appName: body.appName,
      region: body.region,
      gpuType: body.gpuType,
      maxPricePerHourUsd: body.maxPricePerHourUsd
    });

    res.json({
      state,
      provider: state.providers[providerId]
    });
  });

  const handleUpdateCloudSettings = (req: Request, res: Response) => {
    const { preferHomelabFirst, autoTerminateMinutes } = (req.body || {}) as {
      preferHomelabFirst?: boolean;
      autoTerminateMinutes?: number;
    };
    const state = store.updateCloudGlobalSettings({
      preferHomelabFirst,
      autoTerminateMinutes
    });
    res.json({
      state,
      preferHomelabFirst: state.preferHomelabFirst,
      autoTerminateMinutes: state.autoTerminateMinutes
    });
  };

  app.put('/api/v1/cloud/settings', handleUpdateCloudSettings);
  app.patch('/api/v1/cloud/settings', handleUpdateCloudSettings);

  app.post('/api/v1/cloud/providers/:providerId/test', async (req, res) => {
    const providerId = req.params.providerId;
    if (!isCloudProviderId(providerId)) {
      res.status(400).json({ error: `Unknown cloud provider "${providerId}"` });
      return;
    }
    const result = await broker.testCloudProvider(providerId);
    const state = store.getCloudProvidersState();
    res.json({
      ...result,
      provider: state.providers[providerId],
      state
    });
  });

  app.get('/api/v1/parent/overview', async (_req, res) => {
    const household = store.getState();
    const gpuCatalog = await broker.gpuai.listGpuTypes();
    const activeProvider = household.aiProviders.activeProvider;
    res.json({
      household,
      branding: household.branding,
      brandingThemePresets: BRANDING_THEME_PRESETS,
      cloudProviders: household.cloudProviders,
      cloudProvidersMeta: CLOUD_PROVIDER_META,
      liveCloudProvisioning: store.liveCloudProvisioning,
      providers: broker.getProviderSummaries(),
      gpuAiCatalog: gpuCatalog,
      catalog: store.getAllCatalogItems(),
      storeCatalog: CURATED_STORE_APPS,
      activeProviderMeta: AI_PROVIDER_META[activeProvider],
      aiProvidersList: AI_PROVIDER_LIST
    });
  });

  // =========================================================================
  // 8. Household Branding & Full Kid Profile Management (v0.3)
  // =========================================================================
  app.get('/api/v1/parent/branding', (_req, res) => {
    res.json({
      ...store.getBranding(),
      presets: BRANDING_THEME_PRESETS
    });
  });

  app.put('/api/v1/parent/branding', (req, res) => {
    const body = (req.body || {}) as BrandingUpdateInput;
    const updated = store.updateBranding(body);
    res.json({
      ...updated,
      presets: BRANDING_THEME_PRESETS
    });
  });

  const handleApprovalDecision = async (req: Request, res: Response) => {
    const rawId = req.params.approvalId ?? req.params.id;
    const approvalId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!approvalId) {
      res.status(400).json({ error: 'approvalId is required' });
      return;
    }
    const { decision } = req.body as { decision?: 'approved' | 'denied' };
    if (decision !== 'approved' && decision !== 'denied') {
      res.status(400).json({ error: 'decision must be approved or denied' });
      return;
    }
    const resolved = store.resolveApproval(approvalId, decision);
    if (!resolved) {
      res.status(404).json({ error: 'Approval request not found' });
      return;
    }

    if (decision === 'approved' && resolved.kind === 'install' && resolved.installRequest) {
      try {
        const installResult = await installer.installApp({
          ...resolved.installRequest,
          isParentInitiated: true
        });
        if (installResult.app) {
          store.approveAppForKid(resolved.kidId, installResult.app.id);
        }
        res.json({
          approval: resolved,
          installedApp: installResult.app,
          installResult
        });
        return;
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Approval succeeded but install failed',
          approval: resolved
        });
        return;
      }
    }

    res.json({ approval: resolved });
  };

  app.post('/api/v1/parent/approvals/:approvalId', handleApprovalDecision);
  app.post('/api/v1/parent/approvals/:id/decide', handleApprovalDecision);

  app.patch('/api/v1/parent/budget', (req, res) => {
    const { monthlyBudgetCapUsd, liveCloudProvisioning } = req.body || {};
    if (typeof monthlyBudgetCapUsd === 'number') {
      store.updateBudgetCap(monthlyBudgetCapUsd);
    }
    if (typeof liveCloudProvisioning === 'boolean') {
      store.liveCloudProvisioning = liveCloudProvisioning;
    }
    res.json({
      monthlyBudgetCapUsd: store.getState().monthlyBudgetCapUsd,
      monthlySpendUsd: store.getState().monthlySpendUsd,
      liveCloudProvisioning: store.liveCloudProvisioning
    });
  });

  app.post('/api/v1/parent/profiles', (req, res) => {
    const {
      name,
      age,
      ageTier,
      avatarEmoji,
      avatarColor,
      pin,
      pinSymbols,
      dailyLimitMinutes,
      bedtimeHour,
      allowedTiers,
      schedule,
      pinnedAppIds,
      favoriteCategories,
      favoriteTheme
    } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Profile name is required' });
      return;
    }
    const rawPin = Array.isArray(pin) ? pin : Array.isArray(pinSymbols) ? pinSymbols : undefined;
    const profile = store.addProfile({
      name,
      age: Number(age || 9),
      ageTier: ageTier === 'explorer' || ageTier === 'builder' || ageTier === 'teen' ? ageTier : 'builder',
      avatarEmoji: typeof avatarEmoji === 'string' ? avatarEmoji : '🚀',
      avatarColor: typeof avatarColor === 'string' ? avatarColor : '#0E8F90',
      pin: rawPin ? (rawPin as PinSymbol[]) : ['triangle', 'circle', 'square', 'star'],
      dailyLimitMinutes: typeof dailyLimitMinutes === 'number' ? dailyLimitMinutes : undefined,
      bedtimeHour: typeof bedtimeHour === 'number' ? bedtimeHour : undefined,
      allowedTiers: Array.isArray(allowedTiers) ? allowedTiers : undefined,
      schedule: schedule && typeof schedule === 'object' ? schedule : undefined,
      pinnedAppIds: Array.isArray(pinnedAppIds) ? pinnedAppIds : undefined,
      favoriteCategories: Array.isArray(favoriteCategories) ? favoriteCategories : undefined,
      favoriteTheme: typeof favoriteTheme === 'string' ? favoriteTheme : undefined
    });
    res.status(201).json({
      profile,
      profiles: store.getState().profiles
    });
  });

  app.put('/api/v1/parent/profiles/:kidId', (req, res) => {
    const body = (req.body || {}) as KidProfileUpdateRequest;
    const updated = store.updateProfile(req.params.kidId, body);
    if (!updated) {
      res.status(404).json({ error: 'Profile not found' });
      return;
    }
    res.json({
      profile: updated,
      profiles: store.getState().profiles
    });
  });

  app.patch('/api/v1/parent/profiles/:kidId', (req, res) => {
    const updated = store.updateProfile(req.params.kidId, (req.body || {}) as KidProfileUpdateRequest);
    if (!updated) {
      res.status(404).json({ error: 'Profile not found' });
      return;
    }
    res.json({
      profile: updated,
      profiles: store.getState().profiles
    });
  });

  app.delete('/api/v1/parent/profiles/:kidId', (req, res) => {
    const result = store.deleteProfile(req.params.kidId);
    if (!result.deleted) {
      res.status(result.status || 400).json({ error: result.error || 'Could not delete profile' });
      return;
    }
    res.json({
      deleted: true,
      removed: true,
      kidId: req.params.kidId,
      profiles: store.getState().profiles
    });
  });

  app.post('/api/v1/parent/pairing-code', (_req, res) => {
    const pairingCode = store.regeneratePairingCode();
    res.json({ pairingCode });
  });

  app.post('/api/v1/parent/devices/pair', (req, res) => {
    const { code, name = 'New Thin Client', bootMode = 'pepper-seed-wifi' } = req.body || {};
    const device = store.pairNewDevice(String(code || ''), String(name), bootMode);
    if (!device) {
      res.status(400).json({ error: 'Invalid pairing code' });
      return;
    }
    res.status(201).json({ device });
  });

  if (options?.staticUiDir && fs.existsSync(options.staticUiDir)) {
    app.use(express.static(options.staticUiDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(options.staticUiDir!, 'index.html'));
    });
  }

  return { app, store, secrets, broker, installer, pepper };
}
