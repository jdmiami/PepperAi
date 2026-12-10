import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createControlPlaneApp } from './server.js';

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  const { app } = createControlPlaneApp({ publicUrl: 'http://127.0.0.1:0' });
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

test('serves Stage 0/1 netboot manifest and dynamic iPXE script', async () => {
  await withServer(async (base) => {
    const manifestRes = await fetch(`${base}/api/v1/boot/manifest?deviceId=qemu-test`);
    assert.equal(manifestRes.status, 200);
    const manifest = (await manifestRes.json()) as { stage1: { harnessSquashfsUrl: string } };
    assert.ok(manifest.stage1.harnessSquashfsUrl.includes('stage1-harness.squashfs'));

    const ipxeRes = await fetch(`${base}/api/v1/boot/pepper.ipxe`);
    assert.equal(ipxeRes.status, 200);
    const script = await ipxeRes.text();
    assert.ok(script.startsWith('#!ipxe'));
    assert.ok(script.includes('pepper.mode=ipxe-ethernet'));
  });
});

test('supports straight-to-login handshake, kid 4-symbol PIN login, and Pepper AI intent launch', async () => {
  await withServer(async (base) => {
    const handshake = await fetch(`${base}/api/v1/auth/device-handshake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'dev-living-room' })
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

    // Ask Pepper to build a volcano in Minecraft -> routes to Tier 2 Linux GPU + starts hydration!
    const askRes = await fetch(`${base}/api/v1/pepper/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', prompt: 'I want to build a volcano in Minecraft!' })
    });
    assert.equal(askRes.status, 200);
    const ask = (await askRes.json()) as {
      recommendedApp?: { id: string; computeTier: string };
      session?: { id: string; requiredModules: unknown[] };
    };
    assert.equal(ask.recommendedApp?.id, 'minecraft-shaders');
    assert.equal(ask.recommendedApp?.computeTier, 'tier2-linux-gpu');
    assert.ok(ask.session?.id);
    assert.ok((ask.session?.requiredModules.length || 0) >= 2);

    // Suspend cleanly
    const suspendRes = await fetch(`${base}/api/v1/sessions/${ask.session!.id}/suspend`, { method: 'POST' });
    assert.equal(suspendRes.status, 200);
  });
});

test('enforces parent approval for Windows GPU games and allows 1-tap parent unlock', async () => {
  await withServer(async (base) => {
    const blocked = await fetch(`${base}/api/v1/pepper/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', prompt: 'Let me play Roblox!' })
    }).then((r) => r.json() as Promise<{ safety: { allowed: boolean }; approvalRequest?: { id: string } }>);

    assert.equal(blocked.safety.allowed, false);
    assert.ok(blocked.approvalRequest?.id);

    // Parent approves in 1 tap
    const approveRes = await fetch(`${base}/api/v1/parent/approvals/${blocked.approvalRequest!.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approved' })
    });
    assert.equal(approveRes.status, 200);

    // Now Maya can launch Roblox on Windows GPU VM!
    const allowed = await fetch(`${base}/api/v1/pepper/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kidId: 'kid-maya', prompt: 'Let me play Roblox!' })
    }).then((r) => r.json() as Promise<{ safety: { allowed: boolean }; session?: { guestOs: string; id: string } }>);

    assert.equal(allowed.safety.allowed, true);
    assert.equal(allowed.session?.guestOs, 'windows');
    await fetch(`${base}/api/v1/sessions/${allowed.session!.id}/terminate`, { method: 'POST' });
  });
});
