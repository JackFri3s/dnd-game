// Two tabs of one browser are one device: also when they open together, or one of them was
// loaded before the other told the server who they are.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const kept = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });
const tab = (n: string) => import(`../../client/src/device.ts?${n}`) as Promise<typeof import('../../client/src/device.ts')>;

function locks(on: boolean) {
  let last: Promise<unknown> = Promise.resolve();
  const request = (_: string, fn: () => Promise<unknown>) => (last = last.then(fn));
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: on ? { locks: { request } } : {} });
}

for (const on of [true, false]) {
  test(`one key for tabs that open together (${on ? 'with' : 'without'} locks)`, async () => {
    kept.clear();
    locks(on);
    const tabs = await Promise.all(['a', 'b', 'c'].map((t) => tab(t + on)));
    const keys = await Promise.all(tabs.map((t) => t.deviceKey()));
    assert.equal(new Set(keys).size, 1);
    assert.equal(keys[0], kept.get('dnd.key'));
  });
}

test('a tab loaded earlier uses what another one has stored since', async () => {
  kept.clear();
  kept.set('dnd.clientId', 'from-before-keys');
  const [a, b] = await Promise.all([tab('early'), tab('late')]);
  const first = await a.credentials();
  assert.equal(first.old, 'from-before-keys');
  a.setMyId('m-1');
  assert.deepEqual(await b.credentials(), { key: first.key });
  assert.equal(b.myId(), 'm-1');
});

test('a browser that keeps nothing has one key as long as the page is open', async () => {
  const no = () => {
    throw new Error('no storage');
  };
  Object.assign(globalThis, { localStorage: { getItem: no, setItem: no, removeItem: no } });
  const page = await tab('private');
  assert.equal(await page.deviceKey(), await page.deviceKey());
});
