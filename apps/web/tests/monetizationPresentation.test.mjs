import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const monetizationPageUrl = new URL('../src/pages/studio/MonetizationPage.tsx', import.meta.url);

test('Monetization explains manual review without promising approval or inventing thresholds', async () => {
  const source = await readFile(monetizationPageUrl, 'utf8');

  assert.match(source, /administrators review applications manually/i);
  assert.match(source, /applying does not guarantee approval/i);
  assert.doesNotMatch(source, /\d+\s*(?:subscribers?|watch hours?|views?)/i);
  assert.doesNotMatch(source, /guaranteed approval|approval is guaranteed/i);
});

test('Monetization uses verified earnings only and clearly states financial availability limits', async () => {
  const source = await readFile(monetizationPageUrl, 'utf8');

  assert.match(source, /Verified earnings/);
  assert.match(source, /creatorAttributableCents/);
  assert.match(source, /balance details and withdrawal requests are not available/i);
  assert.match(source, /No fees or payout schedule are provided/i);
  assert.doesNotMatch(source, /database|provider|reconciliation|raw error/i);
  assert.doesNotMatch(source, /getApiErrorMessage/);
  assert.match(source, /Monetization status is unavailable right now\. Please try again later\./);
  assert.match(source, /The application could not be confirmed\. Please try again later\./);
});
