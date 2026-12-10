import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import cors from 'cors';
import {
  PEPPER_CATALOG,
  THIN_CLIENT_MODULES,
  evaluateLaunchPolicy,
  findCatalogItem,
  type BootManifest,
  type PinSymbol
} from '@pepperai/shared';
import { HouseholdStore } from './store.js';
import { VmBroker } from './providers/broker.js';
import { PepperAiEngine } from './ai/pepper-engine.js';

export interface ControlPlaneApp {
  app: Express;
  store: HouseholdStore;
  broker: VmBroker;
  pepper: PepperAiEngine;
}

export function createControlPlaneApp(options?: {
  persistPath?: string;
  publicUrl?: string;
  staticUiDir?: string;
  osAssetsDir?: string;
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

  const store = new HouseholdStore(options?.persistPath);
  const broker = new VmBroker(store);
  const pepper = new PepperAiEngine(store, broker);
  const publicUrl = (options?.publicUrl || process.env.PEPPER_PUBLIC_URL || 'http://localhost:4321').replace(/\/$/, '');
  const osAssetsDir = options?.osAssetsDir || process.env.PEPPER_OS_ASSETS_DIR;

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

  // =========================================================================
  // 1. Health, Online Probe & Stage 0/1 Netboot Manifests + Binary Assets
  // =========================================================================
  app.get('/api/v1/health', (_req, res) => {
    res.json({
      status: 'online',
      service: 'pepperai-control-plane',
      version: '0.1.0',
      timestamp: new Date().toISOString()
    });
  });

  app.get('/api/v1/boot/manifest', (req, res) => {
    const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId : 'dev-living-room';
    store.touchDevice(deviceId);

    const requestBase = `${req.protocol}://${req.get('host') || new URL(publicUrl).host}`;
    const stage1File = resolveOsAsset('stage1-harness.squashfs');
    const stage1Meta = stage1File
      ? fileSha256AndMb(stage1File)
      : {
          sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
          sizeMb: 74.2
        };

    const manifest: BootManifest = {
      version: '0.1.0',
      channel: 'stable',
      generatedAt: new Date().toISOString(),
      controlPlaneUrl: requestBase,
      stage0: {
        ipxeVersion: '1.21.1-pepper',
        pepperSeedVersion: '0.1.0-alpine-80tj-wifi',
        ipxeScriptUrl: `${requestBase}/api/v1/boot/pepper.ipxe`
      },
      stage1: {
        kernelUrl: `${requestBase}/api/v1/boot/vmlinuz-pepper`,
        initramfsUrl: `${requestBase}/api/v1/boot/initramfs-stage1.img`,
        harnessSquashfsUrl: `${requestBase}/api/v1/boot/stage1-harness.squashfs`,
        harnessSizeMb: stage1Meta.sizeMb,
        harnessSha256: stage1Meta.sha256
      },
      modulesCatalogUrl: `${requestBase}/api/v1/modules/manifest`
    };
    res.json(manifest);
  });

  app.get('/api/v1/boot/pepper.ipxe', (req, res) => {
    const requestBase = `${req.protocol}://${req.get('host') || new URL(publicUrl).host}`;
    res.type('text/plain').send(
      [
        '#!ipxe',
        `set base_url ${requestBase}/api/v1/boot`,
        'echo [PepperAi] Online! Streaming Stage 1 Pepper AI Harness into RAM...',
        `kernel \${base_url}/vmlinuz-pepper initrd=initramfs-stage1.img quiet splash pepper.control_plane=${requestBase} pepper.mode=ipxe-ethernet`,
        'initrd ${base_url}/initramfs-stage1.img',
        'boot'
      ].join('\n')
    );
  });

  // Stream real built Stage 0/1 OS binaries when present in os/netboot/out
  for (const assetName of [
    'stage1-harness.squashfs',
    'vmlinuz-pepper',
    'initramfs-stage1.img',
    'pepper-seed-80tj-x86_64.img.gz',
    'pepper-ipxe.iso',
    'pepper-ipxe.efi',
    'SHA256SUMS.txt'
  ]) {
    app.get(`/api/v1/boot/${assetName}`, (_req, res) => {
      const filePath = resolveOsAsset(assetName);
      if (!filePath) {
        res.status(404).json({
          error: `Boot asset ${assetName} not built yet. Run os/netboot/stage1-harness/build-stage1.sh or download from GitHub Releases.`
        });
        return;
      }
      res.sendFile(filePath);
    });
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
      household: {
        id: household.id,
        name: household.name,
        pairingCode: household.pairingCode,
        monthlyBudgetCapUsd: household.monthlyBudgetCapUsd,
        monthlySpendUsd: household.monthlySpendUsd
      },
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

    res.json({
      authenticated: true,
      sessionToken: `pepper_tok_${crypto.randomBytes(8).toString('hex')}`,
      profile: publicProfile,
      catalog: PEPPER_CATALOG.map((app) => ({
        ...app,
        policy: evaluateLaunchPolicy({
          profile,
          app,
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

    res.json({
      items: PEPPER_CATALOG.map((app) => ({
        ...app,
        policy: profile
          ? evaluateLaunchPolicy({
              profile,
              app,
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
    const profile = store.getProfile(kidId);
    const appItem = findCatalogItem(appId);
    if (!profile || !appItem) {
      res.status(404).json({ error: 'Profile or catalog app not found' });
      return;
    }

    const household = store.getState();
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
          requestedReason: `${profile.name} tapped ${appItem.title} from the console grid.`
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

  app.post('/api/v1/sessions/:sessionId/terminate', async (req, res) => {
    const updated = await broker.endSession(req.params.sessionId, 'ended');
    if (!updated) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json({ session: updated });
  });

  // =========================================================================
  // 4. Cloud Providers & Parent Companion Dashboard API
  // =========================================================================
  app.get('/api/v1/providers', async (_req, res) => {
    const gpuCatalog = await broker.gpuai.listGpuTypes();
    res.json({
      liveCloudProvisioning: store.liveCloudProvisioning,
      providers: broker.getProviderSummaries(),
      gpuAiCatalog: gpuCatalog
    });
  });

  app.get('/api/v1/parent/overview', async (_req, res) => {
    const household = store.getState();
    const gpuCatalog = await broker.gpuai.listGpuTypes();
    res.json({
      household,
      liveCloudProvisioning: store.liveCloudProvisioning,
      providers: broker.getProviderSummaries(),
      gpuAiCatalog: gpuCatalog,
      catalog: PEPPER_CATALOG
    });
  });

  app.post('/api/v1/parent/approvals/:approvalId', (req, res) => {
    const { decision } = req.body as { decision?: 'approved' | 'denied' };
    if (decision !== 'approved' && decision !== 'denied') {
      res.status(400).json({ error: 'decision must be approved or denied' });
      return;
    }
    const resolved = store.resolveApproval(req.params.approvalId, decision);
    if (!resolved) {
      res.status(404).json({ error: 'Approval request not found' });
      return;
    }
    res.json({ approval: resolved });
  });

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
    const { name, age, ageTier, avatarEmoji, avatarColor, pin, dailyLimitMinutes, bedtimeHour } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Profile name is required' });
      return;
    }
    const profile = store.addProfile({
      name,
      age: Number(age || 9),
      ageTier: ageTier === 'explorer' || ageTier === 'builder' || ageTier === 'teen' ? ageTier : 'builder',
      avatarEmoji: typeof avatarEmoji === 'string' ? avatarEmoji : '🚀',
      avatarColor: typeof avatarColor === 'string' ? avatarColor : '#0E8F90',
      pin: Array.isArray(pin) ? (pin as PinSymbol[]) : ['triangle', 'circle', 'square', 'star'],
      dailyLimitMinutes: typeof dailyLimitMinutes === 'number' ? dailyLimitMinutes : undefined,
      bedtimeHour: typeof bedtimeHour === 'number' ? bedtimeHour : undefined
    });
    res.status(201).json({ profile });
  });

  app.patch('/api/v1/parent/profiles/:kidId', (req, res) => {
    const updated = store.updateProfileLimits(req.params.kidId, req.body || {});
    if (!updated) {
      res.status(404).json({ error: 'Profile not found' });
      return;
    }
    res.json({ profile: updated });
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

  return { app, store, broker, pepper };
}
