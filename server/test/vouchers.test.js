import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVoucherStore, normalizeCode } from '../src/vouchers.js';
import { createApp } from '../src/app.js';

test('codes are read the way people type them', () => {
  assert.equal(normalizeCode('ks-abcd-efgh'), 'KS-ABCD-EFGH');
  assert.equal(normalizeCode(' abcd efgh '), 'KS-ABCD-EFGH');
  assert.equal(normalizeCode('KSABCDEFGH'), 'KS-ABCD-EFGH');
  assert.equal(normalizeCode('ABC'), null);
});

test('a code is worth its amount once', () => {
  const store = createVoucherStore();
  const { code, amount } = store.create(10);
  assert.match(code, /^KS-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(amount, 10);
  assert.deepEqual(store.redeem(code.toLowerCase()), { code, amount: 10 });
  assert.deepEqual(store.redeem(code), { error: 'already_used' });
  assert.deepEqual(store.redeem('KS-AAAA-AAAA'), { error: 'not_found' });
  assert.deepEqual(store.create(7), { error: 'invalid_amount' });
});

test('codes survive a restart when a file is given', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vouchers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'v.json');
  const { code } = createVoucherStore({ file }).create(20);
  const again = createVoucherStore({ file });
  assert.equal(again.redeem(code).amount, 20);
  assert.equal(createVoucherStore({ file }).redeem(code).error, 'already_used');
});

test('HTTP: shop sells a code, app redeems it once', async (t) => {
  const server = createApp({ getModel: () => null, feed: { status: () => ({}) } }).listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;
  const post = (path, body) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const sold = await post('/api/demo/vouchers', { amount: 10 });
  assert.equal(sold.status, 201);
  const { code } = await sold.json();

  const first = await post('/api/demo/vouchers/redeem', { code });
  assert.equal(first.status, 200);
  assert.equal((await first.json()).amount, 10);
  assert.equal((await post('/api/demo/vouchers/redeem', { code })).status, 409);
  assert.equal((await post('/api/demo/vouchers/redeem', { code: 'KS-ZZZZ-ZZZZ' })).status, 404);
  assert.equal((await post('/api/demo/vouchers', { amount: 3 })).status, 400);
});
