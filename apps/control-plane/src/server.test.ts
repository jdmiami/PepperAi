import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  CURATED_STORE_APPS,
  PEPPER_CATALOG,
  type HarnessStreamLaunchPayload,
  type InstallRecipe
} from '@pepperai/shared';
import { createControlPlaneApp } from './server.js';
import { createSessionWireGuardTunnel } from './network/wireguard.js';
import { buildInstallEnv, sanitizeMoonlightAppTitle } from './providers/broker.js';

interface TestServerCtx {
  baseUrl: string;
  dataDir: string;
  statePath: string;
  secretsPath: string;
}

async function withServer(
  fn: (ctx: TestServerCtx) => Promise<void>,
  opts?: { osAssetsDir?: string; preSeedState?: Record<string, unknown> }
) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pepper-cp-test-'));
  const statePath = path.join(dataDir, 'state.json');
  const secretsPath = path.join(dataDir, 'secrets.json');

  if (opts?.preSeedState) {
    fs.writeFileSync(statePath, JSON.stringify(opts.preSeedState, null, 2));
  }

  const { app } = createControlPlaneApp({
    persistPath: statePath,
    secretsPath,
    publicUrl: 'http://127.0.0.1:0',
    osAssetsDir: opts?.osAssetsDir
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn({ baseUrl, dataDir, statePath, secretsPath });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

test('generates standards-compliant 32-byte base64 Curve25519 WireGuard tunnel configs', () => {
  const tunnel = createSessionWireGuardTunnel('sess-lenovo-80tj');
  assert.equal(Buffer.from(tunnel.clientPublicKey, 'base64').length, 32);
  assert.equal(Buffer.from(tunnel.vmPublicKey, 'base64').length, 32);
  assert.ok(tunnel.clientConfig.includes('[Interface]'));
  assert.ok(tunnel.vmConfig.includes('ListenPort = 51820'));
});

test('serves Stage 0/1 netboot manifest with real live SHA-256, GUI squashfs, and streams OS binaries', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pepper-assets-'));
  const fakeStage1 = path.join(tmpDir, 'stage1-harness.squashfs');
  const fakeGui = path.join(tmpDir, 'stage1-gui.squashfs');
  fs.writeFileSync(fakeStage1, Buffer.from('PEPPER_STAGE1_TEST_SQUASHFS_IMAGE'));
  fs.writeFileSync(fakeGui, Buffer.from('PEPPER_STAGE1_GUI_WAYLAND_CAGE_IMAGE'));

  try {
    await withServer(
      async ({ baseUrl: base }) => {
        const manifestRes = await fetch(`${base}/api/v1/boot/manifest?deviceId=qemu-test`);
        assert.equal(manifestRes.status, 200);
        const manifest = (await manifestRes.json()) as {
          stage1: {
            harnessSquashfsUrl: string;
            harnessSha256: string;
            guiSquashfsUrl?: string;
            guiSha256?: string;
            guiSizeMb?: number;
          };
        };
        assert.ok(manifest.stage1.harnessSquashfsUrl.includes('stage1-harness.squashfs'));
        assert.equal(manifest.stage1.harnessSha256.length, 64);
        assert.ok(manifest.stage1.guiSquashfsUrl?.includes('stage1-gui.squashfs'));
        assert.equal(manifest.stage1.guiSha256?.length, 64);
        assert.equal(typeof manifest.stage1.guiSizeMb, 'number');

        const binRes = await fetch(manifest.stage1.harnessSquashfsUrl);
        assert.equal(binRes.status, 200);
        assert.equal(await binRes.text(), 'PEPPER_STAGE1_TEST_SQUASHFS_IMAGE');

        // Also verify /api/v1/os/manifest and /api/v1/os/stage1-gui.squashfs
        const osManifestRes = await fetch(`${base}/api/v1/os/manifest?deviceId=lenovo-80tj`);
        assert.equal(osManifestRes.status, 200);
        const osManifest = (await osManifestRes.json()) as {
          stage1: { guiSquashfsUrl?: string; guiSha256?: string };
        };
        assert.ok(osManifest.stage1.guiSquashfsUrl?.includes('/api/v1/os/stage1-gui.squashfs'));
        assert.equal(osManifest.stage1.guiSha256, manifest.stage1.guiSha256);

        const guiBinRes = await fetch(osManifest.stage1.guiSquashfsUrl!);
        assert.equal(guiBinRes.status, 200);
        assert.equal(await guiBinRes.text(), 'PEPPER_STAGE1_GUI_WAYLAND_CAGE_IMAGE');

        const ipxeRes = await fetch(`${base}/api/v1/boot/pepper.ipxe`);
        assert.equal(ipxeRes.status, 200);
        const script = await ipxeRes.text();
        assert.ok(script.startsWith('#!ipxe'));
      },
      { osAssetsDir: tmpDir }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('supports straight-to-login handshake, kid 4-symbol PIN login, WireGuard tunnel, and Pepper AI launch', async () => {
  await withServer(async ({ baseUrl: base }) => {
    const handshake = await fetch(`${base}/api/v1/auth/device-handshake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'dev-lenovo-80tj' })
    }).then((r) => r.json() as Promise<{ online: boolean; profiles: Array<{ id: string; pin?: unknown }> }>);

    assert.equal(handshake.online, true);
    assert.ok(handshake.profiles.length >= 3);
    assert.equal(handshake.profiles[0].pin, undefined);

    const loginRes = await fetch(`${base}/api/v1/auth/kid-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', pin: ['triangle', 'triangle', 'circle', 'circle'] })
    });
    assert.equal(loginRes.status, 200);

    const ask = await fetch(`${base}/api/v1/pepper/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', prompt: 'I want to build a volcano in Minecraft!' })
    }).then(
      (r) =>
        r.json() as Promise<{
          recommendedApp?: { id: string; computeTier: string };
          session?: { id: string; requiredModules: unknown[] };
        }>
    );
    assert.equal(ask.recommendedApp?.id, 'minecraft-shaders');
    assert.equal(ask.recommendedApp?.computeTier, 'tier2-linux-gpu');
    assert.ok(ask.session?.id);

    // Ephemeral WireGuard config must exist for Moonlight GPU session
    const wgRes = await fetch(`${base}/api/v1/sessions/${ask.session!.id}/wireguard`);
    assert.equal(wgRes.status, 200);
    const wg = (await wgRes.json()) as { clientConfig: string };
    assert.ok(wg.clientConfig.includes('[Peer]'));

    const suspendRes = await fetch(`${base}/api/v1/sessions/${ask.session!.id}/suspend`, { method: 'POST' });
    assert.equal(suspendRes.status, 200);
  });
});

test('enforces parent approval for Windows GPU games, supports 1-tap unlock, and creates custom kid profiles', async () => {
  await withServer(async ({ baseUrl: base }) => {
    const blocked = await fetch(`${base}/api/v1/pepper/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', prompt: 'Let me play Roblox!' })
    }).then((r) => r.json() as Promise<{ safety: { allowed: boolean }; approvalRequest?: { id: string } }>);

    assert.equal(blocked.safety.allowed, false);
    assert.ok(blocked.approvalRequest?.id);

    const approveRes = await fetch(`${base}/api/v1/parent/approvals/${blocked.approvalRequest!.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approved' })
    });
    assert.equal(approveRes.status, 200);

    const allowed = await fetch(`${base}/api/v1/pepper/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', prompt: 'Let me play Roblox!' })
    }).then((r) => r.json() as Promise<{ safety: { allowed: boolean }; session?: { guestOs: string; id: string } }>);

    assert.equal(allowed.safety.allowed, true);
    assert.equal(allowed.session?.guestOs, 'windows');
    await fetch(`${base}/api/v1/sessions/${allowed.session!.id}/terminate`, { method: 'POST' });

    // Parent adds a custom kid profile
    const createdRes = await fetch(`${base}/api/v1/parent/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sofia',
        age: 9,
        ageTier: 'builder',
        avatarEmoji: '🦄',
        pin: ['star', 'star', 'triangle', 'circle']
      })
    });
    assert.equal(createdRes.status, 201);
    const created = (await createdRes.json()) as { profile: { id: string; name: string } };
    assert.equal(created.profile.name, 'Sofia');

    const sofiaLogin = await fetch(`${base}/api/v1/auth/kid-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: created.profile.id, pin: ['star', 'star', 'triangle', 'circle'] })
    });
    assert.equal(sofiaLogin.status, 200);
  });
});

test('supports curated store install, GitHub repo inspection & install, uninstall, and kid install approval workflow', async () => {
  await withServer(async ({ baseUrl: base }) => {
    // 1. Inspect store catalog
    const storeRes = await fetch(`${base}/api/v1/store`);
    assert.equal(storeRes.status, 200);
    const storeData = (await storeRes.json()) as {
      curatedApps: Array<{ id: string }>;
      installedApps: Array<{ id: string }>;
    };
    assert.ok(storeData.curatedApps.length >= 10);
    assert.equal(storeData.installedApps.length, 0);

    // 2. Parent installs a curated store app (Godot Engine 4)
    const installGodotRes = await fetch(`${base}/api/v1/store/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeAppId: 'store-godot-engine', isParentInitiated: true })
    });
    assert.equal(installGodotRes.status, 201);
    const installGodot = (await installGodotRes.json()) as {
      installed: boolean;
      status: string;
      app: { id: string; installRecipe?: InstallRecipe };
    };
    assert.equal(installGodot.installed, true);
    assert.equal(installGodot.status, 'installed');
    assert.equal(installGodot.app.id, 'store-godot-engine');
    assert.equal(installGodot.app.installRecipe?.sourceType, 'flatpak');

    // Verify VM launch env helper encodes PEPPER_INSTALL_* cleanly
    const env = buildInstallEnv(installGodot.app.installRecipe);
    assert.equal(env.PEPPER_INSTALL_SOURCE, 'flatpak');
    assert.equal(env.PEPPER_INSTALL_REF, 'org.godotengine.Godot');
    assert.ok(env.PEPPER_INSTALL_CMD_B64);
    assert.ok(
      Buffer.from(env.PEPPER_INSTALL_CMD_B64!, 'base64')
        .toString('utf8')
        .includes('org.godotengine.Godot')
    );

    // Verify newly installed app appears in /api/v1/bootstrap & can launch carrying installRecipe
    const bootstrapRes = await fetch(`${base}/api/v1/bootstrap`);
    assert.equal(bootstrapRes.status, 200);
    const bootstrap = (await bootstrapRes.json()) as {
      catalog: Array<{ id: string }>;
      storeCatalog: Array<{ id: string }>;
      activeProviderMeta: { id: string };
      aiProvidersList: Array<{ id: string }>;
    };
    assert.ok(bootstrap.catalog.some((a) => a.id === 'store-godot-engine'));
    assert.ok(bootstrap.storeCatalog.length >= 10);
    assert.ok(bootstrap.activeProviderMeta.id);
    assert.equal(bootstrap.aiProvidersList.length, 7);

    const launchGodotRes = await fetch(`${base}/api/v1/sessions/launch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'parent-alex', appId: 'store-godot-engine' })
    });
    assert.equal(launchGodotRes.status, 201);
    const launchGodot = (await launchGodotRes.json()) as {
      session: { id: string; installRecipe?: { sourceRef: string } };
    };
    assert.equal(launchGodot.session.installRecipe?.sourceRef, 'org.godotengine.Godot');
    await fetch(`${base}/api/v1/sessions/${launchGodot.session.id}/terminate`, { method: 'POST' });

    // 3. Inspect GitHub repo + reject dangerous repo strings
    const badInspect = await fetch(`${base}/api/v1/store/inspect-github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: 'owner/repo;rm -rf /' })
    });
    assert.equal(badInspect.status, 400);

    const inspectRes = await fetch(`${base}/api/v1/store/inspect-github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: 'https://github.com/godotengine/godot-demo-projects' })
    });
    assert.equal(inspectRes.status, 200);
    const inspected = (await inspectRes.json()) as {
      inspection: {
        fullName: string;
        repoUrl: string;
        detectedStack: string;
        recipe: { sourceType: string; installCommands: string[] };
      };
    };
    assert.equal(inspected.inspection.fullName, 'godotengine/godot-demo-projects');
    assert.equal(inspected.inspection.repoUrl, 'https://github.com/godotengine/godot-demo-projects');
    assert.equal(inspected.inspection.recipe.sourceType, 'github-repo');
    assert.ok(inspected.inspection.recipe.installCommands[0].startsWith('git clone'));

    // 4. Kid requests installing a GitHub repo -> queued for Parent Approval -> Parent approves -> appears in catalog
    const kidInstallRes = await fetch(`${base}/api/v1/store/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kidId: 'kid-maya',
        sourceType: 'github-repo',
        sourceRef: 'godotengine/godot-demo-projects'
      })
    });
    assert.equal(kidInstallRes.status, 202);
    const kidInstall = (await kidInstallRes.json()) as {
      installed: boolean;
      approvalRequired?: boolean;
      status: string;
      approvalRequest?: { id: string; kind?: string; appId: string };
    };
    assert.equal(kidInstall.installed, false);
    assert.equal(kidInstall.approvalRequired, true);
    assert.equal(kidInstall.status, 'pending-approval');
    assert.equal(kidInstall.approvalRequest?.kind, 'install');
    assert.ok(kidInstall.approvalRequest?.id);

    // Not in catalog yet before parent approves
    const catalogBefore = (await fetch(`${base}/api/v1/catalog?kidId=kid-maya`).then((r) =>
      r.json()
    )) as { items: Array<{ id: string }> };
    assert.equal(
      catalogBefore.items.some((a) => a.id === kidInstall.approvalRequest!.appId),
      false
    );

    // Parent approves via /decide route -> immediately installs into catalog!
    const decideRes = await fetch(
      `${base}/api/v1/parent/approvals/${kidInstall.approvalRequest!.id}/decide`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approved' })
      }
    );
    assert.equal(decideRes.status, 200);
    const decided = (await decideRes.json()) as {
      approval: { status: string };
      installedApp?: { id: string; sourceType: string };
    };
    assert.equal(decided.approval.status, 'approved');
    assert.ok(decided.installedApp?.id);
    assert.equal(decided.installedApp?.sourceType, 'github-repo');

    const catalogAfter = (await fetch(`${base}/api/v1/catalog?kidId=kid-maya`).then((r) =>
      r.json()
    )) as { items: Array<{ id: string }> };
    assert.ok(catalogAfter.items.some((a) => a.id === decided.installedApp!.id));

    // 5. Block unsafe javascript: web app install even for parent
    const unsafeWeb = await fetch(`${base}/api/v1/store/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'web-app',
        sourceRef: 'javascript:alert(1)',
        isParentInitiated: true
      })
    });
    assert.equal(unsafeWeb.status, 403);

    // 6. Uninstall Godot Engine 4 cleanly
    const delRes = await fetch(`${base}/api/v1/store/installed/store-godot-engine`, {
      method: 'DELETE'
    });
    assert.equal(delRes.status, 200);
    const delData = (await delRes.json()) as { removed: boolean; installedApps: Array<{ id: string }> };
    assert.equal(delData.removed, true);
    assert.equal(delData.installedApps.some((a) => a.id === 'store-godot-engine'), false);

    // 7. Natural-language install intent via Pepper AI (parent installs TurboWarp web app)
    const nlInstall = (await fetch(`${base}/api/v1/pepper/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'parent-alex', prompt: 'Please install TurboWarp' })
    }).then((r) => r.json())) as {
      recommendedApp?: { id: string; webAppUrl?: string };
      installResult?: { installed: boolean };
    };
    assert.equal(nlInstall.installResult?.installed, true);
    assert.equal(nlInstall.recommendedApp?.id, 'store-turbowarp-scratch');
    assert.equal(nlInstall.recommendedApp?.webAppUrl, 'https://turbowarp.org/editor');
  });
});

test('manages Multi-AI providers, masks Gemini keys safely, connects ChatGPT account, and auto-detects key prefixes', async () => {
  await withServer(async ({ baseUrl: base, statePath, secretsPath }) => {
    const rawGeminiKey = 'AIzaSyFakeSecretGeminiKey9876543210XYZ';

    // 1. Auto-detect Gemini key prefix without saving first
    const detectOnlyRes = await fetch(`${base}/api/v1/ai/detect-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawKey: rawGeminiKey, saveToProvider: false })
    });
    assert.equal(detectOnlyRes.status, 200);
    const detectOnly = (await detectOnlyRes.json()) as {
      detectedProvider: string | null;
      maskedKey: string;
      saved: boolean;
    };
    assert.equal(detectOnly.detectedProvider, 'gemini');
    assert.equal(detectOnly.saved, false);
    assert.notEqual(detectOnly.maskedKey, rawGeminiKey);
    assert.ok(!JSON.stringify(detectOnly).includes(rawGeminiKey));

    // 2. Save Gemini key via PUT /api/v1/ai/providers/gemini & verify masking + file permissions
    const saveGeminiRes = await fetch(`${base}/api/v1/ai/providers/gemini`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey: rawGeminiKey,
        model: 'gemini-2.5-flash',
        setActive: true
      })
    });
    assert.equal(saveGeminiRes.status, 200);
    const savedGemini = (await saveGeminiRes.json()) as {
      activeProvider: string;
      provider: { configured: boolean; maskedKey?: string; model: string };
    };
    assert.equal(savedGemini.activeProvider, 'gemini');
    assert.equal(savedGemini.provider.configured, true);
    assert.equal(savedGemini.provider.model, 'gemini-2.5-flash');
    assert.ok(savedGemini.provider.maskedKey?.includes('...'));
    assert.ok(!JSON.stringify(savedGemini).includes(rawGeminiKey));

    // Raw key MUST NOT appear in GET /api/v1/ai/providers, GET /api/v1/bootstrap, or state.json!
    const getProvidersText = await fetch(`${base}/api/v1/ai/providers`).then((r) => r.text());
    assert.ok(!getProvidersText.includes(rawGeminiKey));

    const getBootstrapText = await fetch(`${base}/api/v1/bootstrap`).then((r) => r.text());
    assert.ok(!getBootstrapText.includes(rawGeminiKey));

    const stateOnDisk = fs.readFileSync(statePath, 'utf-8');
    assert.ok(!stateOnDisk.includes(rawGeminiKey));

    // secrets.json MUST exist with strict 0o600 permissions
    const secretsStat = fs.statSync(secretsPath);
    assert.equal(secretsStat.mode & 0o777, 0o600);

    // 3. Connect ChatGPT Subscription Account & activate it
    const chatgptRes = await fetch(`${base}/api/v1/ai/providers/chatgpt-account`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountConnected: true,
        accountEmail: 'alex@rivera.family',
        setActive: true
      })
    });
    assert.equal(chatgptRes.status, 200);
    const chatgptData = (await chatgptRes.json()) as {
      activeProvider: string;
      provider: { configured: boolean; accountConnected?: boolean; accountEmail?: string };
    };
    assert.equal(chatgptData.activeProvider, 'chatgpt-account');
    assert.equal(chatgptData.provider.configured, true);
    assert.equal(chatgptData.provider.accountConnected, true);
    assert.equal(chatgptData.provider.accountEmail, 'alex@rivera.family');

    // Test ChatGPT provider connection endpoint
    const testChatGptRes = await fetch(`${base}/api/v1/ai/providers/chatgpt-account/test`, {
      method: 'POST'
    });
    assert.equal(testChatGptRes.status, 200);
    const testChatGpt = (await testChatGptRes.json()) as { ok: boolean; message: string };
    assert.equal(testChatGpt.ok, true);
    assert.ok(testChatGpt.message.includes('alex@rivera.family'));

    // Ask Pepper in ChatGPT Subscription Companion mode
    const chatAsk = (await fetch(`${base}/api/v1/pepper/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', prompt: 'Hello Pepper! What should we do?' })
    }).then((r) => r.json())) as { llmSource: string; reply: string };
    assert.equal(chatAsk.llmSource, 'chatgpt-account');
    assert.ok(chatAsk.reply.toLowerCase().includes('chatgpt'));

    // Test built-in Kid-Safe Engine switch + test endpoint
    const switchRes = await fetch(`${base}/api/v1/ai/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: 'kid-safe-engine' })
    });
    assert.equal(switchRes.status, 200);
    const testBuiltin = (await fetch(`${base}/api/v1/ai/providers/kid-safe-engine/test`, {
      method: 'POST'
    }).then((r) => r.json())) as { ok: boolean; latencyMs: number };
    assert.equal(testBuiltin.ok, true);
    assert.ok(testBuiltin.latencyMs >= 0);
  });
});

test('manages Mini Browser custom bookmarks and rejects unsafe bookmark schemes', async () => {
  await withServer(async ({ baseUrl: base }) => {
    const initial = (await fetch(`${base}/api/v1/mini-browser/bookmarks`).then((r) =>
      r.json()
    )) as { bookmarks: Array<{ id: string; url: string }> };
    assert.ok(initial.bookmarks.some((b) => b.url === 'https://chatgpt.com'));
    assert.ok(initial.bookmarks.some((b) => b.url === 'pepper://vault'));

    // Add custom parent portal bookmark
    const addRes = await fetch(`${base}/api/v1/mini-browser/bookmarks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Family Password Portal',
        url: 'https://vault.rivera.home/keys',
        category: 'custom',
        description: 'Self-hosted household key portal'
      })
    });
    assert.equal(addRes.status, 201);
    const added = (await addRes.json()) as {
      bookmark: { id: string; title: string; isCustom?: boolean };
      bookmarks: Array<{ id: string }>;
    };
    assert.equal(added.bookmark.title, 'Family Password Portal');
    assert.equal(added.bookmark.isCustom, true);
    assert.ok(added.bookmarks.some((b) => b.id === added.bookmark.id));

    // Reject javascript: bookmark
    const badRes = await fetch(`${base}/api/v1/mini-browser/bookmarks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Bad', url: 'javascript:alert(1)' })
    });
    assert.equal(badRes.status, 400);

    // Delete custom bookmark
    const delRes = await fetch(`${base}/api/v1/mini-browser/bookmarks/${added.bookmark.id}`, {
      method: 'DELETE'
    });
    assert.equal(delRes.status, 200);
    const afterDel = (await delRes.json()) as {
      removed: boolean;
      bookmarks: Array<{ id: string }>;
    };
    assert.equal(afterDel.removed, true);
    assert.equal(afterDel.bookmarks.some((b) => b.id === added.bookmark.id), false);
  });
});

test('secures Parent Password Vault with scrypt auth, 401 rejection, AES-256-GCM encryption, and entry reveal', async () => {
  await withServer(async ({ baseUrl: base, secretsPath, statePath }) => {
    // 1. Initial status is unconfigured & locked
    const initStatus = (await fetch(`${base}/api/v1/vault/status`).then((r) => r.json())) as {
      configured: boolean;
      unlocked: boolean;
      entryCount: number;
    };
    assert.equal(initStatus.configured, false);
    assert.equal(initStatus.unlocked, false);
    assert.equal(initStatus.entryCount, 0);

    // Entries route rejected without valid vault token
    const lockedEntriesRes = await fetch(`${base}/api/v1/vault/entries`);
    assert.equal(lockedEntriesRes.status, 401);

    // 2. Setup parent vault
    const setupRes = await fetch(`${base}/api/v1/vault/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'parent-alex',
        password: 'CorrectHorseBatteryStaple!42'
      })
    });
    assert.equal(setupRes.status, 201);
    const setup = (await setupRes.json()) as {
      configured: boolean;
      unlocked: boolean;
      vaultToken: string;
      username: string;
    };
    assert.equal(setup.configured, true);
    assert.equal(setup.unlocked, true);
    assert.ok(setup.vaultToken.startsWith('pvault_'));

    // Duplicate setup returns 409 Conflict
    const dupSetup = await fetch(`${base}/api/v1/vault/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'hacker', password: 'password123' })
    });
    assert.equal(dupSetup.status, 409);

    // 3. Wrong password returns 401
    const wrongPassRes = await fetch(`${base}/api/v1/vault/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'parent-alex', password: 'WrongPassword!' })
    });
    assert.equal(wrongPassRes.status, 401);

    // 4. Correct password returns 200 + fresh vaultToken
    const unlockRes = await fetch(`${base}/api/v1/vault/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'parent-alex',
        password: 'CorrectHorseBatteryStaple!42'
      })
    });
    assert.equal(unlockRes.status, 200);
    const unlocked = (await unlockRes.json()) as { unlocked: boolean; vaultToken: string };
    assert.equal(unlocked.unlocked, true);
    assert.ok(unlocked.vaultToken);

    // 5. Add encrypted vault entry
    const rawPortalSecret = 'super-secret-chatgpt-portal-pass-999';
    const addEntryRes = await fetch(`${base}/api/v1/vault/entries`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Pepper-Vault-Token': unlocked.vaultToken
      },
      body: JSON.stringify({
        label: 'ChatGPT Family Plus Login',
        kind: 'portal-login',
        portalUrl: 'https://chatgpt.com',
        username: 'alex@rivera.family',
        providerId: 'chatgpt-account',
        secret: rawPortalSecret,
        notes: 'Family ChatGPT Plus subscription'
      })
    });
    assert.equal(addEntryRes.status, 201);
    const added = (await addEntryRes.json()) as {
      entry: { id: string; label: string; hasSecret: boolean; maskedSecret?: string };
    };
    assert.equal(added.entry.label, 'ChatGPT Family Plus Login');
    assert.equal(added.entry.hasSecret, true);
    assert.ok(!JSON.stringify(added).includes(rawPortalSecret));

    // Verify secrets.json on disk does NOT store plaintext password or plaintext entry secret!
    const rawSecretsFile = fs.readFileSync(secretsPath, 'utf-8');
    assert.ok(!rawSecretsFile.includes('CorrectHorseBatteryStaple!42'));
    assert.ok(!rawSecretsFile.includes(rawPortalSecret));
    assert.equal(fs.statSync(secretsPath).mode & 0o777, 0o600);

    // Verify state.json marks vaultConfigured: true without any secrets
    const rawStateFile = fs.readFileSync(statePath, 'utf-8');
    assert.ok(rawStateFile.includes('"vaultConfigured": true'));
    assert.ok(!rawStateFile.includes(rawPortalSecret));

    // 6. List entries (masked only)
    const listRes = await fetch(`${base}/api/v1/vault/entries`, {
      headers: { 'X-Pepper-Vault-Token': unlocked.vaultToken }
    });
    assert.equal(listRes.status, 200);
    const listText = await listRes.text();
    assert.ok(!listText.includes(rawPortalSecret));

    // 7. Reveal entry decrypts exact secret
    const revealRes = await fetch(`${base}/api/v1/vault/entries/${added.entry.id}/reveal`, {
      method: 'POST',
      headers: { 'X-Pepper-Vault-Token': unlocked.vaultToken }
    });
    assert.equal(revealRes.status, 200);
    const revealData = (await revealRes.json()) as {
      revealed: { id: string; label: string; username?: string; secret: string };
    };
    assert.equal(revealData.revealed.id, added.entry.id);
    assert.equal(revealData.revealed.secret, rawPortalSecret);

    // 8. Delete entry
    const delRes = await fetch(`${base}/api/v1/vault/entries/${added.entry.id}`, {
      method: 'DELETE',
      headers: { 'X-Pepper-Vault-Token': unlocked.vaultToken }
    });
    assert.equal(delRes.status, 200);
    const delBody = (await delRes.json()) as { removed: boolean; entries: unknown[] };
    assert.equal(delBody.removed, true);
    assert.equal(delBody.entries.length, 0);
  });
});

test('migrates legacy v0.1 state.json files cleanly into v0.2 schema', async () => {
  const legacyV01State = {
    id: 'house-legacy',
    name: 'Legacy v0.1 Console',
    pairingCode: 'PEP-101',
    monthlyBudgetCapUsd: 20,
    monthlySpendUsd: 1.5,
    llmProvider: 'kid-safe-engine',
    profiles: [
      {
        id: 'parent-alex',
        name: 'Alex (Parent)',
        age: 38,
        ageTier: 'parent',
        avatarEmoji: '🛡️',
        avatarColor: '#1E293B',
        pin: ['triangle', 'circle', 'square', 'star'],
        dailyLimitMinutes: 999,
        usedMinutesToday: 0,
        bedtimeHour: 24,
        approvedAppIds: [],
        blockedAppIds: [],
        favoriteTheme: 'studio-slate'
      }
    ],
    devices: [],
    pendingApprovals: [],
    activeSessions: [],
    activityLog: []
  };

  await withServer(
    async ({ baseUrl: base }) => {
      const boot = (await fetch(`${base}/api/v1/bootstrap`).then((r) => r.json())) as {
        household: {
          id: string;
          installedApps: unknown[];
          aiProviders: { activeProvider: string; providers: Record<string, unknown> };
          miniBrowserBookmarks: unknown[];
          vaultConfigured: boolean;
        };
      };
      assert.equal(boot.household.id, 'house-legacy');
      assert.ok(Array.isArray(boot.household.installedApps));
      assert.equal(boot.household.aiProviders.activeProvider, 'kid-safe-engine');
      assert.equal(Object.keys(boot.household.aiProviders.providers).length, 7);
      assert.ok(boot.household.miniBrowserBookmarks.length >= 8);
      assert.equal(boot.household.vaultConfigured, false);
    },
    { preSeedState: legacyV01State }
  );
});

test('manages cloud providers with masked secrets, real GPU.ai/Fly.io/Homelab probes, Homelab prefer-first routing, and Moonlight launch payload', async () => {
  // 1. Local mock HTTP server simulating GPU.ai and Fly.io Machines REST APIs
  const receivedRequests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
  const mockCloudServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c as Buffer));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let parsedBody: Record<string, unknown> | undefined;
      if (rawBody) {
        try {
          parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
        } catch {
          // ignore non-json
        }
      }
      receivedRequests.push({
        method: req.method || 'GET',
        url: req.url || '/',
        body: parsedBody
      });

      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && req.url === '/gpu-types') {
        res.end(
          JSON.stringify({
            data: [
              { gpu_type: 'RTX_4090', vram_gb: 24, min_price_per_hour: 0.39, available: true },
              { gpu_type: 'L4', vram_gb: 24, min_price_per_hour: 0.29, available: true }
            ]
          })
        );
        return;
      }
      if (req.method === 'POST' && req.url === '/instances') {
        res.statusCode = 202;
        res.end(
          JSON.stringify({
            id: 'gpuai-live-8899',
            price_per_hour: 0.35,
            connection: {
              app_url: 'https://gpuai-live-8899.apps.gpu.ai',
              hostname: '198.51.100.42'
            }
          })
        );
        return;
      }
      if (req.method === 'DELETE' && req.url?.startsWith('/instances/')) {
        res.end(JSON.stringify({ deleted: true }));
        return;
      }
      if (req.method === 'GET' && req.url === '/apps/rivera-cpu/machines') {
        res.end(JSON.stringify([{ id: 'fly-m1' }, { id: 'fly-m2' }]));
        return;
      }
      if (req.method === 'POST' && req.url === '/apps/rivera-cpu/machines') {
        res.end(JSON.stringify({ id: 'fly-live-42', region: 'ord' }));
        return;
      }
      if (req.method === 'POST' && req.url === '/apps/rivera-cpu/machines/fly-live-42/stop') {
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.method === 'DELETE' && req.url?.startsWith('/apps/rivera-cpu/machines/fly-live-42')) {
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'not found' }));
    });
  });

  await new Promise<void>((resolve) => mockCloudServer.listen(0, '127.0.0.1', resolve));
  const mockCloudPort = (mockCloudServer.address() as AddressInfo).port;
  const mockCloudBase = `http://127.0.0.1:${mockCloudPort}`;

  // 2. Local TCP server simulating Home PC Sunshine host on port 47989
  const mockSunshineTcp = net.createServer((socket) => {
    socket.end();
  });
  await new Promise<void>((resolve) => mockSunshineTcp.listen(0, '127.0.0.1', resolve));
  const mockSunshinePort = (mockSunshineTcp.address() as AddressInfo).port;

  try {
    await withServer(async ({ baseUrl: base, statePath, secretsPath }) => {
      const rawGpuKey = 'gpu_secret_live_key_998877665544';
      const rawFlyToken = 'FlyV1_secret_machine_token_1122334455';
      const rawSunshinePin = '7419';

      // Initial GET /api/v1/cloud/providers
      const initCloudRes = await fetch(`${base}/api/v1/cloud/providers`);
      assert.equal(initCloudRes.status, 200);
      const initCloud = (await initCloudRes.json()) as {
        state: {
          preferHomelabFirst: boolean;
          autoTerminateMinutes: number;
          providers: Record<string, { liveMode: boolean }>;
        };
        providers: Array<{ id: string }>;
      };
      assert.equal(initCloud.state.preferHomelabFirst, true);
      assert.equal(initCloud.state.autoTerminateMinutes, 30);
      assert.equal(initCloud.providers.length, 4);
      assert.equal(initCloud.state.providers.gpuai.liveMode, false);

      // Reject unknown provider & invalid endpoint URL
      const badProvRes = await fetch(`${base}/api/v1/cloud/providers/invalid-cloud`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ liveMode: true })
      });
      assert.equal(badProvRes.status, 400);

      const badUrlRes = await fetch(`${base}/api/v1/cloud/providers/gpuai`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: 'javascript:alert(1)' })
      });
      assert.equal(badUrlRes.status, 400);

      // Save GPU.ai key + custom endpoint + L4 GPU + liveMode=true
      const saveGpuRes = await fetch(`${base}/api/v1/cloud/providers/gpuai`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credential: rawGpuKey,
          endpoint: mockCloudBase,
          gpuType: 'l4',
          maxPricePerHourUsd: 0.45,
          liveMode: true
        })
      });
      assert.equal(saveGpuRes.status, 200);
      const saveGpuBody = (await saveGpuRes.json()) as {
        provider: { configured: boolean; maskedCredential?: string; gpuType?: string; liveMode: boolean };
      };
      assert.equal(saveGpuBody.provider.configured, true);
      assert.equal(saveGpuBody.provider.gpuType, 'l4');
      assert.equal(saveGpuBody.provider.liveMode, true);
      assert.ok(saveGpuBody.provider.maskedCredential?.includes('...'));
      assert.ok(!JSON.stringify(saveGpuBody).includes(rawGpuKey));

      // Save Fly.io token + appName + mock endpoint + liveMode=true
      const saveFlyRes = await fetch(`${base}/api/v1/cloud/providers/fly`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credential: rawFlyToken,
          endpoint: mockCloudBase,
          appName: 'rivera-cpu',
          region: 'ord',
          liveMode: true
        })
      });
      assert.equal(saveFlyRes.status, 200);
      const saveFlyText = await saveFlyRes.text();
      assert.ok(!saveFlyText.includes(rawFlyToken));

      // Verify NO raw secrets ever appear in GET routes or state.json, and secrets.json is 0o600
      const cloudGetText = await fetch(`${base}/api/v1/cloud/providers`).then((r) => r.text());
      const bootstrapText = await fetch(`${base}/api/v1/bootstrap`).then((r) => r.text());
      const overviewText = await fetch(`${base}/api/v1/parent/overview`).then((r) => r.text());
      const stateDiskText = fs.readFileSync(statePath, 'utf-8');
      for (const blob of [cloudGetText, bootstrapText, overviewText, stateDiskText]) {
        assert.ok(!blob.includes(rawGpuKey));
        assert.ok(!blob.includes(rawFlyToken));
      }
      assert.equal(fs.statSync(secretsPath).mode & 0o777, 0o600);

      // Test GPU.ai connection probe against mock endpoint
      const testGpuRes = await fetch(`${base}/api/v1/cloud/providers/gpuai/test`, { method: 'POST' });
      assert.equal(testGpuRes.status, 200);
      const testGpu = (await testGpuRes.json()) as {
        ok: boolean;
        reachable: boolean;
        mode: string;
        details?: { gpuCount?: number };
        provider: { lastTestOk?: boolean; lastTestedAt?: string };
      };
      assert.equal(testGpu.ok, true);
      assert.equal(testGpu.reachable, true);
      assert.equal(testGpu.mode, 'live');
      assert.equal(testGpu.details?.gpuCount, 2);
      assert.equal(testGpu.provider.lastTestOk, true);
      assert.ok(testGpu.provider.lastTestedAt);

      // Test Fly.io connection probe against mock endpoint
      const testFlyRes = await fetch(`${base}/api/v1/cloud/providers/fly/test`, { method: 'POST' });
      assert.equal(testFlyRes.status, 200);
      const testFly = (await testFlyRes.json()) as {
        ok: boolean;
        reachable: boolean;
        details?: { machineCount?: number };
      };
      assert.equal(testFly.ok, true);
      assert.equal(testFly.reachable, true);
      assert.equal(testFly.details?.machineCount, 2);

      // Launch live Fly.io Linux CPU session -> returns live https://rivera-cpu.fly.dev URL & cleans up on terminate
      const flyLaunchRes = await fetch(`${base}/api/v1/sessions/launch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kidId: 'kid-maya', appId: 'scratch-lab' })
      });
      assert.equal(flyLaunchRes.status, 201);
      const flyLaunch = (await flyLaunchRes.json()) as {
        session: {
          id: string;
          providerId: string;
          providerInstanceId: string;
          streamEndpoint?: { url?: string; mode: string };
        };
      };
      assert.equal(flyLaunch.session.providerId, 'fly');
      assert.equal(flyLaunch.session.providerInstanceId, 'fly-live-42');
      assert.equal(flyLaunch.session.streamEndpoint?.url, 'https://rivera-cpu.fly.dev');
      assert.equal(flyLaunch.session.streamEndpoint?.mode, 'live');

      const flyPayload = (await fetch(
        `${base}/api/v1/sessions/${flyLaunch.session.id}/launch-payload`
      ).then((r) => r.json())) as HarnessStreamLaunchPayload;
      assert.equal(flyPayload.liveStreamUrl, 'https://rivera-cpu.fly.dev');
      assert.equal(flyPayload.protocol, 'webrtc-selkies');

      await fetch(`${base}/api/v1/sessions/${flyLaunch.session.id}/terminate`, { method: 'POST' });
      assert.ok(
        receivedRequests.some((r) => r.method === 'DELETE' && r.url.includes('/machines/fly-live-42'))
      );

      // Launch live GPU.ai Minecraft session -> hits POST /instances with L4 + PEPPER_WG_CONFIG_B64
      const gpuLaunchRes = await fetch(`${base}/api/v1/sessions/launch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kidId: 'kid-maya', appId: 'minecraft-shaders' })
      });
      assert.equal(gpuLaunchRes.status, 201);
      const gpuLaunch = (await gpuLaunchRes.json()) as {
        session: { id: string; providerId: string; providerInstanceId: string };
      };
      assert.equal(gpuLaunch.session.providerId, 'gpuai');
      assert.equal(gpuLaunch.session.providerInstanceId, 'gpuai-live-8899');
      const gpuPostReq = receivedRequests.find((r) => r.method === 'POST' && r.url === '/instances');
      assert.ok(gpuPostReq);
      assert.equal(gpuPostReq?.body?.gpu_type, 'L4');
      assert.ok(
        (gpuPostReq?.body?.env as Record<string, string> | undefined)?.PEPPER_WG_CONFIG_B64
      );

      // Verify GET /api/v1/sessions/:id/launch-payload returns valid wgConfigB64 + H.264 VA-API payload
      const gpuPayloadRes = await fetch(
        `${base}/api/v1/sessions/${gpuLaunch.session.id}/launch-payload`
      );
      assert.equal(gpuPayloadRes.status, 200);
      const gpuPayload = (await gpuPayloadRes.json()) as HarnessStreamLaunchPayload;
      assert.equal(gpuPayload.sessionId, gpuLaunch.session.id);
      assert.equal(gpuPayload.protocol, 'moonlight-wireguard');
      assert.equal(gpuPayload.host, '198.51.100.42');
      assert.equal(gpuPayload.port, 47989);
      assert.equal(gpuPayload.codec, 'h264');
      assert.equal(gpuPayload.fps, 60);
      assert.equal(gpuPayload.resolution, '1280x720');
      assert.equal(gpuPayload.bitrateKbps, 12000);
      assert.equal(gpuPayload.hwaccel, 'vaapi');
      assert.ok(gpuPayload.wgConfigB64);
      const decodedWg = Buffer.from(gpuPayload.wgConfigB64!, 'base64').toString('utf8');
      assert.ok(decodedWg.includes('[Interface]'));
      assert.ok(decodedWg.includes('[Peer]'));

      await fetch(`${base}/api/v1/sessions/${gpuLaunch.session.id}/terminate`, { method: 'POST' });
      assert.ok(
        receivedRequests.some((r) => r.method === 'DELETE' && r.url === '/instances/gpuai-live-8899')
      );

      // Configure live Homelab Sunshine host + test real TCP reachability + verify preferHomelabFirst routing
      const saveHomelabRes = await fetch(`${base}/api/v1/cloud/providers/homelab`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          liveMode: true,
          endpoint: `127.0.0.1:${mockSunshinePort}`,
          credential: rawSunshinePin
        })
      });
      assert.equal(saveHomelabRes.status, 200);
      const saveHomelabText = await saveHomelabRes.text();
      assert.ok(!saveHomelabText.includes(rawSunshinePin));
      assert.ok(!fs.readFileSync(statePath, 'utf-8').includes(rawSunshinePin));

      const testHomelabRes = await fetch(`${base}/api/v1/cloud/providers/homelab/test`, {
        method: 'POST'
      });
      assert.equal(testHomelabRes.status, 200);
      const testHomelab = (await testHomelabRes.json()) as {
        ok: boolean;
        reachable: boolean;
        details?: { protocol?: string; port?: number };
      };
      assert.equal(testHomelab.ok, true);
      assert.equal(testHomelab.reachable, true);
      assert.equal(testHomelab.details?.protocol, 'tcp-sunshine');
      assert.equal(testHomelab.details?.port, mockSunshinePort);

      // Update global cloud settings
      const settingsRes = await fetch(`${base}/api/v1/cloud/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferHomelabFirst: true, autoTerminateMinutes: 15 })
      });
      assert.equal(settingsRes.status, 200);
      const settingsData = (await settingsRes.json()) as {
        preferHomelabFirst: boolean;
        autoTerminateMinutes: number;
      };
      assert.equal(settingsData.preferHomelabFirst, true);
      assert.equal(settingsData.autoTerminateMinutes, 15);

      // With preferHomelabFirst=true & live Homelab, Minecraft routes to Homelab at $0/hr instead of GPU.ai!
      const homelabLaunch = (await fetch(`${base}/api/v1/sessions/launch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kidId: 'kid-maya', appId: 'minecraft-shaders' })
      }).then((r) => r.json())) as {
        session: { id: string; providerId: string; costPerHourUsd: number };
      };
      assert.equal(homelabLaunch.session.providerId, 'homelab');
      assert.equal(homelabLaunch.session.costPerHourUsd, 0);

      const homelabPayload = (await fetch(
        `${base}/api/v1/sessions/${homelabLaunch.session.id}/launch-payload`
      ).then((r) => r.json())) as HarnessStreamLaunchPayload;
      assert.equal(homelabPayload.host, '127.0.0.1');
      assert.equal(homelabPayload.port, mockSunshinePort);
      assert.equal(homelabPayload.sunshinePin, rawSunshinePin);
      assert.ok(homelabPayload.wgConfigB64);
      await fetch(`${base}/api/v1/sessions/${homelabLaunch.session.id}/terminate`, { method: 'POST' });

      // Clear Fly credential cleanly
      const clearFlyRes = await fetch(`${base}/api/v1/cloud/providers/fly`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearCredential: true, liveMode: false })
      });
      assert.equal(clearFlyRes.status, 200);
      const clearedFly = (await clearFlyRes.json()) as {
        provider: { configured: boolean; maskedCredential?: string };
      };
      assert.equal(clearedFly.provider.configured, false);
      assert.equal(clearedFly.provider.maskedCredential, undefined);

      // Shut down mock Sunshine listener and verify TCP probe reports unreachable cleanly
      await new Promise<void>((resolve) => mockSunshineTcp.close(() => resolve()));
      const failHomelabRes = await fetch(`${base}/api/v1/cloud/providers/homelab/test`, {
        method: 'POST'
      });
      const failHomelab = (await failHomelabRes.json()) as { ok: boolean; reachable: boolean };
      assert.equal(failHomelab.ok, false);
      assert.equal(failHomelab.reachable, false);
    });
  } finally {
    await new Promise<void>((resolve) => mockCloudServer.close(() => resolve()));
    if (mockSunshineTcp.listening) {
      await new Promise<void>((resolve) => mockSunshineTcp.close(() => resolve()));
    }
  }
});

test('supports household branding customization, kid profile editing, quiet-hours bedtime enforcement, and profile delete protection', async () => {
  await withServer(async ({ baseUrl: base, statePath }) => {
    // 1. GET default branding
    const initBrand = (await fetch(`${base}/api/v1/parent/branding`).then((r) => r.json())) as {
      householdName: string;
      branding: { consoleTitle: string; mascotName: string; accentColor: string };
      presets: Array<{ id: string }>;
    };
    assert.equal(initBrand.branding.consoleTitle, 'PepperAi');
    assert.equal(initBrand.branding.mascotName, 'Pepper');
    assert.equal(initBrand.presets.length, 5);

    // 2. PUT branding updates + verify normalization, persistence, and handshake/bootstrap propagation
    const updateBrandRes = await fetch(`${base}/api/v1/parent/branding`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        householdName: 'Lopez Family Arcade',
        consoleTitle: 'RocketBox',
        tagline: 'Safe Home Cloud Console',
        mascotName: 'Sparky',
        accentColor: '#2563eb',
        secondaryColor: '#f59e0b',
        welcomeMessage: 'Pick your pilot badge to launch!'
      })
    });
    assert.equal(updateBrandRes.status, 200);
    const updatedBrand = (await updateBrandRes.json()) as {
      householdName: string;
      branding: {
        consoleTitle: string;
        mascotName: string;
        accentColor: string;
        secondaryColor: string;
      };
    };
    assert.equal(updatedBrand.householdName, 'Lopez Family Arcade');
    assert.equal(updatedBrand.branding.consoleTitle, 'RocketBox');
    assert.equal(updatedBrand.branding.mascotName, 'Sparky');
    assert.equal(updatedBrand.branding.accentColor, '#2563EB');
    assert.equal(updatedBrand.branding.secondaryColor, '#F59E0B');

    // Sanitization guard: blank consoleTitle / invalid hex color should keep existing valid values
    const sanitizeRes = await fetch(`${base}/api/v1/parent/branding`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        consoleTitle: '   ',
        mascotName: '',
        accentColor: 'javascript:alert(1)'
      })
    });
    assert.equal(sanitizeRes.status, 200);
    const sanitized = (await sanitizeRes.json()) as {
      branding: { consoleTitle: string; mascotName: string; accentColor: string };
    };
    assert.equal(sanitized.branding.consoleTitle, 'RocketBox');
    assert.equal(sanitized.branding.mascotName, 'Sparky');
    assert.equal(sanitized.branding.accentColor, '#2563EB');

    // Verify branding persisted to disk and returned in bootstrap & device-handshake
    const stateDisk = JSON.parse(fs.readFileSync(statePath, 'utf-8')) as {
      name: string;
      branding: { consoleTitle: string };
    };
    assert.equal(stateDisk.name, 'Lopez Family Arcade');
    assert.equal(stateDisk.branding.consoleTitle, 'RocketBox');

    const handshake = (await fetch(`${base}/api/v1/auth/device-handshake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'dev-lenovo-80tj' })
    }).then((r) => r.json())) as {
      branding: { consoleTitle: string };
      household: { name: string; branding: { mascotName: string } };
    };
    assert.equal(handshake.branding.consoleTitle, 'RocketBox');
    assert.equal(handshake.household.name, 'Lopez Family Arcade');
    assert.equal(handshake.household.branding.mascotName, 'Sparky');

    // 3. Edit Kid Profile (PIN, pinnedAppIds, schedule) via PUT /api/v1/parent/profiles/:kidId
    const curHour = new Date().getHours();
    const quietStart = (curHour + 2) % 24;
    const quietEnd = (curHour + 4) % 24;

    const editRes = await fetch(`${base}/api/v1/parent/profiles/kid-maya`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Maya Star',
        age: 8,
        pinSymbols: ['star', 'circle', 'square', 'triangle'],
        pinnedAppIds: ['story-studio', 'pixel-sketch'],
        schedule: {
          enabled: true,
          startHour: quietStart,
          endHour: quietEnd,
          weekendBonusMinutes: 45
        }
      })
    });
    assert.equal(editRes.status, 200);
    const edited = (await editRes.json()) as {
      profile: {
        name: string;
        age: number;
        pinnedAppIds?: string[];
        schedule?: { enabled: boolean; startHour: number; endHour: number };
      };
    };
    assert.equal(edited.profile.name, 'Maya Star');
    assert.equal(edited.profile.age, 8);
    assert.deepEqual(edited.profile.pinnedAppIds, ['story-studio', 'pixel-sketch']);
    assert.equal(edited.profile.schedule?.enabled, true);

    // Old PIN fails; new PIN succeeds
    const oldPinRes = await fetch(`${base}/api/v1/auth/kid-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', pin: ['triangle', 'triangle', 'circle', 'circle'] })
    });
    assert.equal(oldPinRes.status, 401);

    const newPinRes = await fetch(`${base}/api/v1/auth/kid-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', pin: ['star', 'circle', 'square', 'triangle'] })
    });
    assert.equal(newPinRes.status, 200);

    // 4. Quiet-Hours bedtime enforcement blocks launch outside schedule window
    const quietBlockedRes = await fetch(`${base}/api/v1/sessions/launch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', appId: 'pixel-sketch' })
    });
    assert.equal(quietBlockedRes.status, 403);
    const quietBlocked = (await quietBlockedRes.json()) as {
      safety: { allowed: boolean; flaggedCategory?: string };
    };
    assert.equal(quietBlocked.safety.allowed, false);
    assert.equal(quietBlocked.safety.flaggedCategory, 'bedtime');

    // Open schedule window (0..24) -> launch succeeds
    await fetch(`${base}/api/v1/parent/profiles/kid-maya`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schedule: { enabled: true, startHour: 0, endHour: 24, weekendBonusMinutes: 30 }
      })
    });
    const openLaunchRes = await fetch(`${base}/api/v1/sessions/launch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', appId: 'pixel-sketch' })
    });
    assert.equal(openLaunchRes.status, 201);
    const openLaunch = (await openLaunchRes.json()) as { session: { id: string } };
    await fetch(`${base}/api/v1/sessions/${openLaunch.session.id}/terminate`, { method: 'POST' });

    // 5. Profile Delete + Last-Kid-Profile Protection + Parent Protection
    const delParentRes = await fetch(`${base}/api/v1/parent/profiles/parent-alex`, {
      method: 'DELETE'
    });
    assert.equal(delParentRes.status, 400);

    const delLeoRes = await fetch(`${base}/api/v1/parent/profiles/kid-leo`, {
      method: 'DELETE'
    });
    assert.equal(delLeoRes.status, 200);
    const delLeo = (await delLeoRes.json()) as {
      deleted: boolean;
      kidId: string;
      profiles: Array<{ id: string }>;
    };
    assert.equal(delLeo.deleted, true);
    assert.equal(delLeo.kidId, 'kid-leo');
    assert.equal(delLeo.profiles.some((p) => p.id === 'kid-leo'), false);

    // Maya is now the last remaining kid profile -> deletion MUST be rejected with 400
    const delLastKidRes = await fetch(`${base}/api/v1/parent/profiles/kid-maya`, {
      method: 'DELETE'
    });
    assert.equal(delLastKidRes.status, 400);

    // Missing profile -> 404
    const delMissingRes = await fetch(`${base}/api/v1/parent/profiles/kid-does-not-exist`, {
      method: 'DELETE'
    });
    assert.equal(delMissingRes.status, 404);
  });
});

test('migrates v0.2 state.json cleanly into v0.3 schema with default branding and cloudProviders', async () => {
  const prevSandbox = process.env.PEPPER_GPUAI_SANDBOX;
  process.env.PEPPER_GPUAI_SANDBOX = 'false';

  const legacyV02State = {
    id: 'house-v02',
    name: 'v0.2 Family Console',
    pairingCode: 'PEP-202',
    monthlyBudgetCapUsd: 35,
    monthlySpendUsd: 4.25,
    llmProvider: 'gemini',
    profiles: [
      {
        id: 'kid-sam',
        name: 'Sam',
        age: 10,
        ageTier: 'builder',
        avatarEmoji: '🚀',
        avatarColor: '#0EA5A4',
        pin: ['triangle', 'circle', 'square', 'star'],
        dailyLimitMinutes: 100,
        usedMinutesToday: 12,
        bedtimeHour: 21,
        approvedAppIds: ['pixel-sketch'],
        blockedAppIds: [],
        favoriteTheme: 'ocean-forge'
      },
      {
        id: 'parent-alex',
        name: 'Alex (Parent)',
        age: 39,
        ageTier: 'parent',
        avatarEmoji: '🛡️',
        avatarColor: '#1E293B',
        pin: ['triangle', 'circle', 'square', 'star'],
        dailyLimitMinutes: 999,
        usedMinutesToday: 0,
        bedtimeHour: 24,
        approvedAppIds: [],
        blockedAppIds: [],
        favoriteTheme: 'studio-slate'
      }
    ],
    devices: [],
    pendingApprovals: [],
    activeSessions: [],
    activityLog: [],
    installedApps: [
      {
        id: 'custom-v02-app',
        title: 'Custom v0.2 Web App',
        tagline: 'Preserved across migration',
        category: 'learn',
        computeTier: 'tier0-local',
        guestOs: 'none',
        streamProtocol: 'local-ram',
        minAgeTier: 'explorer',
        requiresParentApproval: false,
        estimatedCostPerHourUsd: 0,
        requiredModules: [],
        accentColor: '#10B981',
        badgeLabel: 'Web App',
        controllerSupport: 'partial',
        warmupTopic: 'coding',
        keywords: ['custom'],
        isCustomInstalled: true,
        webAppUrl: 'https://example.org'
      }
    ],
    aiProviders: {
      activeProvider: 'gemini',
      providers: {
        gemini: { configured: false, model: 'gemini-2.5-flash' }
      }
    },
    miniBrowserBookmarks: [
      {
        id: 'bm-custom-v02',
        title: 'My Custom Portal',
        url: 'https://portal.example.org',
        category: 'custom',
        description: 'Preserved bookmark',
        isCustom: true
      }
    ],
    vaultConfigured: false
  };

  try {
    await withServer(
      async ({ baseUrl: base }) => {
        const boot = (await fetch(`${base}/api/v1/bootstrap`).then((r) => r.json())) as {
          household: {
            id: string;
            name: string;
            branding: { consoleTitle: string; mascotName: string; accentColor: string };
            cloudProviders: {
              preferHomelabFirst: boolean;
              autoTerminateMinutes: number;
              providers: Record<string, { liveMode: boolean; enabled: boolean }>;
            };
            installedApps: Array<{ id: string }>;
          };
          branding: { consoleTitle: string };
          cloudProviders: { providers: Record<string, { liveMode: boolean }> };
        };

        assert.equal(boot.household.id, 'house-v02');
        assert.equal(boot.household.name, 'v0.2 Family Console');
        assert.equal(boot.household.installedApps[0]?.id, 'custom-v02-app');
        assert.equal(boot.household.branding.consoleTitle, 'PepperAi');
        assert.equal(boot.household.branding.mascotName, 'Pepper');
        assert.equal(boot.household.branding.accentColor, '#FF6B35');
        assert.equal(boot.branding.consoleTitle, 'PepperAi');
        assert.equal(boot.household.cloudProviders.preferHomelabFirst, true);
        assert.equal(boot.household.cloudProviders.autoTerminateMinutes, 30);
        assert.deepEqual(
          Object.keys(boot.household.cloudProviders.providers).sort(),
          ['fly', 'gpuai', 'homelab', 'windows-gpu']
        );
        // PEPPER_GPUAI_SANDBOX=false env toggle activates GPU.ai liveMode on migrated v0.2 state!
        assert.equal(boot.household.cloudProviders.providers.gpuai.liveMode, true);
        assert.equal(boot.cloudProviders.providers.fly.liveMode, false);
      },
      { preSeedState: legacyV02State }
    );
  } finally {
    if (prevSandbox === undefined) {
      delete process.env.PEPPER_GPUAI_SANDBOX;
    } else {
      process.env.PEPPER_GPUAI_SANDBOX = prevSandbox;
    }
  }
});

test('sanitizes all moonlight-wireguard catalog app titles to satisfy pepper-harnessd validate_app_title', async () => {
  // Exact disallowed character set from packages/harness-daemon/src/launcher.rs::validate_app_title
  const disallowedPattern = /[;|&$`()<>\\"'{}[\]!*?~\x00-\x1f\x7f]/;
  const moonlightItems = [...PEPPER_CATALOG, ...CURATED_STORE_APPS].filter(
    (item) => item.streamProtocol === 'moonlight-wireguard'
  );
  assert.ok(moonlightItems.length >= 6);

  for (const item of moonlightItems) {
    const sanitized = sanitizeMoonlightAppTitle(item.title);
    assert.ok(sanitized.length > 0 && sanitized.length <= 128, `Invalid length for ${item.id}: "${sanitized}"`);
    assert.ok(!sanitized.startsWith('-'), `Leading hyphen for ${item.id}: "${sanitized}"`);
    assert.equal(disallowedPattern.test(sanitized), false, `Disallowed char in ${item.id}: "${sanitized}"`);
  }

  // Spot-check the 4 titles with & or () plus edge cases
  assert.equal(sanitizeMoonlightAppTitle('3D Character & World Forge'), '3D Character and World Forge');
  assert.equal(sanitizeMoonlightAppTitle('Roblox Studio & Worlds'), 'Roblox Studio and Worlds');
  assert.equal(sanitizeMoonlightAppTitle('Stardew Valley (Steam)'), 'Stardew Valley Steam');
  assert.equal(sanitizeMoonlightAppTitle('Roblox Player (Winget)'), 'Roblox Player Winget');
  assert.equal(sanitizeMoonlightAppTitle('---$bad;title()'), 'bad title');
  assert.equal(sanitizeMoonlightAppTitle('()&'), 'and');
  assert.equal(sanitizeMoonlightAppTitle('() ; |'), 'Desktop');

  // End-to-end launch-payload verification for apps whose titles contain &
  await withServer(async ({ baseUrl: base }) => {
    for (const appId of ['blender-3d-maker', 'roblox-windows-gpu']) {
      const launchRes = await fetch(`${base}/api/v1/sessions/launch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kidId: 'parent-alex', appId })
      });
      assert.equal(launchRes.status, 201);
      const { session } = (await launchRes.json()) as { session: { id: string } };
      const payload = (await fetch(`${base}/api/v1/sessions/${session.id}/launch-payload`).then((r) =>
        r.json()
      )) as HarnessStreamLaunchPayload;
      assert.equal(disallowedPattern.test(payload.appTitle), false);
      assert.ok(!payload.appTitle.startsWith('-'));
      assert.ok(payload.appTitle.includes('and'));
      await fetch(`${base}/api/v1/sessions/${session.id}/terminate`, { method: 'POST' });
    }
  });
});

test('supports PEPPER_OS_CDN_URL fallback redirect for pepper-full USB image and stage1-gui.squashfs', async () => {
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pepper-empty-assets-'));
  const cdnBase = 'https://cdn.example.invalid/pepperai/v0.3.1';

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pepper-cp-cdn-test-'));
  const { app } = createControlPlaneApp({
    persistPath: path.join(dataDir, 'state.json'),
    secretsPath: path.join(dataDir, 'secrets.json'),
    publicUrl: 'http://127.0.0.1:0',
    osAssetsDir: emptyDir,
    osCdnUrl: cdnBase
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const manifestRes = await fetch(`${baseUrl}/api/v1/os/manifest?deviceId=lenovo-80tj`);
    assert.equal(manifestRes.status, 200);
    const manifest = (await manifestRes.json()) as {
      stage1: { guiSquashfsUrl?: string; harnessSquashfsUrl: string };
    };
    assert.equal(manifest.stage1.guiSquashfsUrl, `${cdnBase}/stage1-gui.squashfs`);
    assert.equal(manifest.stage1.harnessSquashfsUrl, `${cdnBase}/stage1-harness.squashfs`);

    const fullRedirect = await fetch(`${baseUrl}/api/v1/os/pepper-full-80tj-x86_64.img.gz`, {
      redirect: 'manual'
    });
    assert.equal(fullRedirect.status, 302);
    assert.equal(fullRedirect.headers.get('location'), `${cdnBase}/pepper-full-80tj-x86_64.img.gz`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(emptyDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
