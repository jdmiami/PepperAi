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

  // =========================================================================
  // 1. Health, Online Probe & Stage 0/1 Netboot Manifests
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

    const manifest: BootManifest = {
      version: '0.1.0',
      channel: 'stable',
      generatedAt: new Date().toISOString(),
      controlPlaneUrl: publicUrl,
      stage0: {
        ipxeVersion: '1.21.1-pepper',
        pepperSeedVersion: '0.1.0-alpine-wifi6',
        ipxeScriptUrl: `${publicUrl}/api/v1/boot/pepper.ipxe`
      },
      stage1: {
        kernelUrl: `${publicUrl}/api/v1/boot/vmlinuz-pepper`,
        initramfsUrl: `${publicUrl}/api/v1/boot/initramfs-stage1.img`,
        harnessSquashfsUrl: `${publicUrl}/api/v1/boot/stage1-harness.squashfs`,
        harnessSizeMb: 74.2,
        harnessSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      },
      modulesCatalogUrl: `${publicUrl}/api/v1/modules/manifest`
    };
    res.json(manifest);
  });

  app.get('/api/v1/boot/pepper.ipxe', (_req, res) => {
    res.type('text/plain').send(
      [
        '#!ipxe',
        `set base_url ${publicUrl}/api/v1/boot`,
        'echo [PepperAi] Online! Streaming Stage 1 Pepper AI Harness into RAM...',
        `kernel \${base_url}/vmlinuz-pepper initrd=initramfs-stage1.img quiet splash pepper.control_plane=${publicUrl} pepper.mode=ipxe-ethernet`,
        'initrd ${base_url}/initramfs-stage1.img',
        'boot'
      ].join('\n')
    );
  });

  app.get('/api/v1/modules/manifest', (_req, res) => {
    res.json({
      generatedAt: new Date().toISOString(),
      modules: THIN_CLIENT_MODULES.map((m) => ({
        ...m,
        downloadUrl: `${publicUrl}${m.downloadPath}`
      }))
    });
  });

  app.get('/api/v1/modules/bundle/:moduleId', (req, res) => {
    const id = req.params.moduleId.replace(/\.(tar\.zst|squashfs)$/, '');
    const mod = THIN_CLIENT_MODULES.find((m) => m.id === id);
    if (!mod) {
      res.status(404).json({ error: 'Module not found' });
      return;
    }
    const payload = Buffer.from(`PEPPERAI_MODULE_BUNDLE:${mod.id}:${mod.version}`, 'utf-8');
    res.setHeader('X-Pepper-Module-Id', mod.id);
    res.setHeader('X-Pepper-Sha256', crypto.createHash('sha256').update(payload).digest('hex'));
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
