// Signing in by email: the code and the link each work once, the code only on the device that
// asked, a few tries only, and nobody learns from it who has an account.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { idOfKey } from '../../worker/devices.ts';
import { signInEmail } from '../../worker/email.ts';

registerHooks({
  resolve: (what, ctx, next) =>
    what === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }', shortCircuit: true } : next(what, ctx),
});
const { default: worker, Account, DmIndex, Guard } = await import('../../worker/index.ts');

function memory() {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (k: string) => data.get(k),
    put: async (k: string | object, v?: unknown) => void (typeof k === 'string' ? data.set(k, v) : Object.entries(k).forEach(([a, b]) => data.set(a, b))),
    delete: async (k: string | string[]) => void [k].flat().forEach((x) => data.delete(x)),
    deleteAll: async () => data.clear(),
    list: async ({ prefix }: { prefix: string }) => new Map([...data].filter(([k]) => k.startsWith(prefix))),
  };
}
const account = () => new Account({ storage: memory() } as never, {} as never);
const ANA = 'someone@example.com';

test('the code works once, and only on the device that asked', async () => {
  const a = account();
  const { digits, token } = (await a.startLogin(ANA, 'phone'))!;
  assert.match(digits, /^\d{8}$/);
  assert.equal(await a.finishWithDigits('stranger', digits), 'gone');
  const done = await a.finishWithDigits('phone', digits);
  assert.ok(typeof done === 'object' && done.email === ANA && (await a.check(done.session)) === ANA);
  // (the link of the same email is used up with it)
  assert.equal(await a.finishWithDigits('phone', digits), 'gone');
  assert.equal(await a.finishLogin(token), null);
});

test('five wrong codes void the email, also when they come at once', async () => {
  const a = account();
  const { digits, token } = (await a.startLogin(ANA, 'phone'))!;
  const wrong = digits === '00000000' ? '11111111' : '00000000';
  const said = await Promise.all(Array.from({ length: 5 }, () => a.finishWithDigits('phone', wrong)));
  assert.deepEqual(said, ['wrong', 'wrong', 'wrong', 'wrong', 'gone']);
  assert.equal(await a.finishWithDigits('phone', digits), 'gone');
  assert.equal(await a.finishLogin(token), null);
});

test('only the newest email counts, for twenty minutes, and an address gets five an hour', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000_000_000 });
  const a = account();
  const first = (await a.startLogin(ANA, 'phone'))!;
  const second = (await a.startLogin(ANA, 'phone'))!;
  assert.equal(await a.finishLogin(first.token), null);
  t.mock.timers.tick(20 * 60 * 1000 + 1);
  assert.equal(await a.finishWithDigits('phone', second.digits), 'gone');
  for (let i = 0; i < 3; i++) assert.ok(await a.startLogin(ANA, `device ${i}`));
  assert.equal(await a.startLogin(ANA, 'phone'), null);
  t.mock.timers.tick(60 * 60 * 1000);
  assert.ok(await a.startLogin(ANA, 'phone'));
});

/** The Worker with everything in memory; `refuse`: the error Cloudflare answers a send with. */
function site(refuse?: { code?: string }, allow: string | undefined = [ANA, 'b@example.com', ...Array.from({ length: 10 }, (_, i) => `a${i}@example.com`)].join(', ')) {
  const mails: Record<string, unknown>[] = [];
  const env: Record<string, unknown> = { EMAIL_FROM: 'game@example.com', SIGN_IN_ALLOWED: allow };
  const space = (Kind: new (ctx: never, env: never) => object) => {
    const made = new Map<string, object>();
    return { idFromName: (n: string) => n, get: (n: string) => made.get(n) ?? made.set(n, new Kind({ storage: memory() } as never, env as never)).get(n) };
  };
  env.ACCOUNT = space(Account);
  env.DM_INDEX = space(DmIndex);
  env.GUARD = space(Guard);
  env.EMAIL = {
    send: async (m: Record<string, unknown>) => {
      if (refuse) throw Object.assign(new Error(`not to ${String(m.to)}`), refuse);
      mails.push(m);
      return { messageId: '1' };
    },
  };
  const post = async (path: string, body: object, ip = '1.1.1.1') => {
    const res = await worker.fetch!(new Request(`https://x.test/api/auth/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'cf-connecting-ip': ip } }) as never, env as never, {} as never);
    return { status: res.status, body: (await res.json()) as Record<string, string> };
  };
  const devices = async (key: string) => {
    const index = env.DM_INDEX as { idFromName: (n: string) => string; get: (n: string) => InstanceType<typeof DmIndex> };
    return index.get(index.idFromName(`device:${await idOfKey(key)}`));
  };
  return { post, mails, devices };
}
const PHONE = { key: 'a'.repeat(48) };

test('asking sends the email, in the language of the device, and tells the page nothing of what it says', async () => {
  const { post, mails } = site();
  const asked = await post('start', { email: ANA, lang: 'es', ...PHONE });
  assert.deepEqual(asked, { status: 200, body: { ok: true } });
  const [mail] = mails;
  assert.equal(mail.to, ANA);
  assert.deepEqual(mail.from, { email: 'game@example.com', name: 'dnd' });
  const code = /(\d{4} \d{4})/.exec(String(mail.text))![1];
  assert.equal(mail.subject, `Tu código de acceso: ${code}`);
  assert.equal((await post('finish', { email: ANA, digits: '12', ...PHONE })).status, 400);
  assert.equal((await post('finish', { email: ANA, digits: code, key: 'b'.repeat(48) })).status, 400);
  const done = await post('finish', { email: ANA, digits: code, ...PHONE });
  assert.equal(done.body.email, ANA);
  assert.deepEqual((await post('me', { session: done.body.session })).body, { email: ANA });
});

test('what Cloudflare refuses is said in plain words, the same for every address', async (t) => {
  const logged: string[] = [];
  t.mock.method(console, 'error', (...a: unknown[]) => void logged.push(a.join(' ')));
  for (const [code, status, says] of [
    ['E_RECIPIENT_NOT_ALLOWED', 403, /can't send email to this address yet/],
    ['E_RECIPIENT_PLAN_RESTRICTED', 403, /can't send email to this address yet/],
    ['E_SENDER_DOMAIN_NOT_CONFIGURED', 403, /can't send email to this address yet/],
    ['E_INTERNAL_SERVER_ERROR', 502, /try again later/],
    [undefined, 502, /try again later/],
  ] as const) {
    const { post } = site({ code });
    const res = await post('start', { email: ANA, ...PHONE });
    assert.equal(res.status, status);
    assert.match(res.body.error, says);
  }
  assert.ok(!logged.join().includes(ANA), 'the log has no addresses');
  // A code for an address nobody asked for, with or without an account: the same words.
  const { post } = site();
  await post('start', { email: ANA, ...PHONE });
  const other = { digits: '12345678', key: 'c'.repeat(48) };
  assert.deepEqual(await post('finish', { email: ANA, ...other }), await post('finish', { email: 'nobody@example.com', ...other }));
});

test('one visitor asks ten times an hour at most, whatever the address', async () => {
  const { post, mails } = site();
  for (let i = 0; i < 10; i++) assert.equal((await post('start', { email: `a${i}@example.com`, ...PHONE })).status, 200);
  assert.equal((await post('start', { email: 'b@example.com', ...PHONE })).status, 429);
  assert.equal(mails.length, 10);
  assert.equal((await post('start', { email: 'b@example.com', ...PHONE }, '2.2.2.2')).status, 200);
});

test('without the list signing in is off, and with it only those addresses get an email', async () => {
  const off = site(undefined, '');
  assert.deepEqual((await off.post('ready', {})).body, { on: false });
  assert.equal((await off.post('start', { email: ANA, ...PHONE })).status, 403);
  const some = site(undefined, ` ${ANA.toUpperCase()} `);
  assert.deepEqual((await some.post('ready', {})).body, { on: true });
  assert.equal((await some.post('start', { email: 'stranger@example.com', ...PHONE })).status, 403);
  assert.equal((await some.post('start', { email: ANA, ...PHONE })).status, 200);
  assert.deepEqual([off.mails.length, some.mails.length], [0, 1]);
});

test('deleting an account forgets the address and every sign-in', async () => {
  const { post, mails } = site();
  await post('start', { email: ANA, ...PHONE });
  const digits = /(\d{4} \d{4})/.exec(String(mails[0].text))![1];
  const { session } = (await post('finish', { email: ANA, digits, ...PHONE })).body;
  assert.equal((await post('delete', { session: `${session.split('.')[0]}.${'x'.repeat(32)}`, ...PHONE })).status, 401);
  assert.equal((await post('delete', { session, ...PHONE })).status, 200);
  assert.equal((await post('me', { session })).status, 401);
});

test('a device from before a deletion sees nothing of a new account for the same address, and can always sign out', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000_000_000 });
  const { post, mails, devices } = site();
  const signIn = async (key: string) => {
    await post('start', { email: ANA, key });
    const digits = /(\d{4} \d{4})/.exec(String(mails.at(-1)!.text))![1];
    return (await post('finish', { email: ANA, digits, key })).body.session;
  };
  const tablet = { key: 't'.repeat(48) };
  await signIn(tablet.key);
  await post('delete', { session: await signIn(PHONE.key), ...PHONE });
  t.mock.timers.tick(1);
  await signIn(PHONE.key);
  const laptop = 'l'.repeat(48);
  await signIn(laptop);
  await (await devices(laptop)).add('NEWKEY');
  assert.deepEqual(await (await devices(tablet.key)).list(), []);
  assert.deepEqual(await (await devices(PHONE.key)).list(), ['NEWKEY']);
  await post('signout', PHONE);
  assert.deepEqual(await (await devices(PHONE.key)).list(), []);
});

test('the email holds the code and the link, as text and as a page', () => {
  const m = signInEmail('12345678', 'https://x.test/signin#abc.def', 'en');
  for (const part of [m.text, m.html]) assert.ok(part.includes('1234 5678') && part.includes('https://x.test/signin#abc.def'));
});
