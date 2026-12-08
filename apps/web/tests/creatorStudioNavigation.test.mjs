import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const studioLayoutUrl = new URL('../src/pages/studio/StudioLayout.tsx', import.meta.url);

test('Creator Studio desktop and mobile navigation contain only the five creator sections', async () => {
  const source = await readFile(studioLayoutUrl, 'utf8');
  const navigation = source.match(/const navigation = \[([\s\S]*?)\n\];/)?.[1];
  assert.ok(navigation, 'Studio navigation definition should exist');

  assert.deepEqual(
    [...navigation.matchAll(/label: '([^']+)'/g)].map(([, label]) => label),
    ['Overview', 'Content', 'Monetization', 'Comments', 'Settings'],
  );
  assert.doesNotMatch(navigation, /Wallets|Transactions|Statements|Earnings breakdown|Escrow|Withdrawals/);
  assert.equal((source.match(/navigation\.map\(/g) ?? []).length, 2);
});
