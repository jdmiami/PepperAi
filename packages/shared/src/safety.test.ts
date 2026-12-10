import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLaunchPolicy, evaluatePromptSafety } from './safety.js';
import { findCatalogItem } from './catalog.js';
import type { KidProfile } from './types.js';

const explorerKid: KidProfile = {
  id: 'kid-maya',
  name: 'Maya',
  age: 7,
  ageTier: 'explorer',
  avatarEmoji: '🦊',
  avatarColor: '#FF6B35',
  pin: ['triangle', 'triangle', 'circle', 'circle'],
  dailyLimitMinutes: 90,
  usedMinutesToday: 20,
  bedtimeHour: 21,
  approvedAppIds: ['minecraft-shaders'],
  blockedAppIds: [],
  favoriteTheme: 'sunny-arcade'
};

test('blocks unsafe prompts with kid-friendly redirect', () => {
  const res = evaluatePromptSafety('How do I bypass parent pin?');
  assert.equal(res.allowed, false);
  assert.equal(res.flaggedCategory, 'unsafe-content');
  assert.ok(res.kidFriendlyMessage?.includes('Scratch'));
});

test('allows safe creative prompts', () => {
  const res = evaluatePromptSafety('Let us build a volcano in Minecraft!');
  assert.equal(res.allowed, true);
});

test('enforces parent approval for Windows GPU gaming apps', () => {
  const roblox = findCatalogItem('roblox-windows-gpu')!;
  const res = evaluateLaunchPolicy({
    profile: explorerKid,
    app: roblox,
    monthlySpendUsd: 2.5,
    monthlyBudgetCapUsd: 25
  });
  assert.equal(res.allowed, false);
  assert.equal(res.requiresParentApproval, true);
});

test('enforces monthly cloud budget cap while still allowing free Tier 0 local apps', () => {
  const minecraft = findCatalogItem('minecraft-shaders')!;
  const sketch = findCatalogItem('pixel-sketch')!;

  const blockedGpu = evaluateLaunchPolicy({
    profile: explorerKid,
    app: minecraft,
    monthlySpendUsd: 25,
    monthlyBudgetCapUsd: 25
  });
  assert.equal(blockedGpu.allowed, false);
  assert.equal(blockedGpu.flaggedCategory, 'budget-cap');

  const allowedLocal = evaluateLaunchPolicy({
    profile: explorerKid,
    app: sketch,
    monthlySpendUsd: 25,
    monthlyBudgetCapUsd: 25
  });
  assert.equal(allowedLocal.allowed, true);
});
