import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createControlPlaneApp } from './server.js';
import { createSessionWireGuardTunnel } from './network/wireguard.js';

async function withServer(
  fn: (baseUrl: string) => Promise<void>,
  opts?: { osAssetsDir?: string }
) {
  const { app } = createControlPlaneApp({
    publicUrl: 'http://127.0.0.1:0',
    osAssetsDir: opts?.osAssetsDir
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('generates standards-compliant 32-byte base64 Curve25519 WireGuard tunnel configs', () => {
  const tunnel = createSessionWireGuardTunnel('sess-lenovo-80tj');
  assert.equal(Buffer.from(tunnel.clientPublicKey, 'base64').length, 32);
  assert.equal(Buffer.from(tunnel.vmPublicKey, 'base64').length, 32);
  assert.ok(tunnel.clientConfig.includes('[Interface]'));
  assert.ok(tunnel.vmConfig.includes('ListenPort = 51820'));
});

test('serves Stage 0/1 netboot manifest with real live SHA-256 and streams OS binaries', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pepper-assets-'));
  const fakeStage1 = path.join(tmpDir, 'stage1-harness.squashfs');
  fs.writeFileSync(fakeStage1, Buffer.from('PEPPER_STAGE1_TEST_SQUASHFS_IMAGE'));

  try {
    await withServer(
      async (base) => {
        const manifestRes = await fetch(`${base}/api/v1/boot/manifest?deviceId=qemu-test`);
        assert.equal(manifestRes.status, 200);
        const manifest = (await manifestRes.json()) as {
          stage1: { harnessSquashfsUrl: string; harnessSha256: string };
        };
        assert.ok(manifest.stage1.harnessSquashfsUrl.includes('stage1-harness.squashfs'));
        assert.equal(manifest.stage1.harnessSha256.length, 64);

        const binRes = await fetch(manifest.stage1.harnessSquashfsUrl);
        assert.equal(binRes.status, 200);
        const body = await binRes.text();
        assert.equal(body, 'PEPPER_STAGE1_TEST_SQUASHFS_IMAGE');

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
  await withServer(async (base) => {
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
  await withServer(async (base) => {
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
