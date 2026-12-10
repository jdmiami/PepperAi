import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { InstallRecipe } from '@pepperai/shared';
import { createControlPlaneApp } from './server.js';
import { createSessionWireGuardTunnel } from './network/wireguard.js';
import { buildInstallEnv } from './providers/broker.js';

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
