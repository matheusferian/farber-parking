// deno test supabase/functions/_shared/sms/link-fallback.test.ts — fake DB, no Twilio.
import { assertEquals } from 'jsr:@std/assert@1';
import { countSegments } from './templates.ts';
import { isPassWord, NO_LINK_BODY, noLinkCopyFor, passReply, passReplyBody, passReplyKeys, sendNoLinkCopy, type BlockedRow } from './link-fallback.ts';

const row = (o: Partial<BlockedRow> = {}): BlockedRow => ({
  id: 'orig-1', direction: 'outbound', template_key: 'CHECK_IN_PASS', message_type: 'CHECK_IN',
  body: 'Welcome to Makers Air Valet! ... https://airvalet.farberos.com/a#abc', passenger_id: 7, ticket_snapshot: '1116-6',
  phone_e164: '+15615550100', status: 'undelivered', ...o,
});

Deno.test('no-link copies are 1 segment and carry no link', () => {
  for (const b of Object.values(NO_LINK_BODY)) {
    assertEquals(countSegments(b), 1);
    assertEquals(/https?:|www\.|\.com/.test(b), false);
    assertEquals(b.includes('Reply PASS'), true);
  }
});

Deno.test('only a carrier-filtered link text gets a copy', () => {
  assertEquals(noLinkCopyFor('30007', 'undelivered', row()), NO_LINK_BODY.CHECK_IN_PASS);
  assertEquals(noLinkCopyFor('30007', 'undelivered', row({ template_key: 'DELIVERED' })), NO_LINK_BODY.DELIVERED);
  assertEquals(noLinkCopyFor('30005', 'undelivered', row()), null);                                   // number can't get texts
  assertEquals(noLinkCopyFor('30007', 'delivered', row()), null);
  assertEquals(noLinkCopyFor('30007', 'undelivered', row({ template_key: 'HANGAR19_WELCOME_BACK' })), null);
  assertEquals(noLinkCopyFor('30007', 'undelivered', row({ template_key: 'CHECK_IN_PASS_NOLINK' })), null); // the copy never loops
  assertEquals(noLinkCopyFor('30007', 'undelivered', row({ body: 'no link here' })), null);
  assertEquals(noLinkCopyFor('30007', 'undelivered', null), null);
});

// Minimal fake of the supabase-js calls sendNoLinkCopy makes.
function fakeAdmin(orig: BlockedRow | null) {
  const inserted: Record<string, unknown>[] = [], updates: Record<string, unknown>[] = [], rpcs: Record<string, unknown>[] = [];
  const keys = new Set<string>();
  const admin = {
    from: (_t: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: orig }) }) }),
      insert: (v: Record<string, unknown>) => ({ select: () => ({ maybeSingle: async () => {
        if (keys.has(String(v.idempotency_key))) return { data: null, error: { code: '23505' } };
        keys.add(String(v.idempotency_key)); inserted.push(v); return { data: { id: 'copy-' + inserted.length }, error: null };
      } }) }),
      update: (v: Record<string, unknown>) => ({ eq: (_c: string, id: string) => ({ is: async () => { updates.push({ id, ...v }); return {}; } }) }),
    }),
    rpc: async (_fn: string, a: Record<string, unknown>) => { rpcs.push(a); return { data: null, error: null }; },
  };
  return { admin, inserted, updates, rpcs };
}

Deno.test('blocked welcome → one copy without link, alert closed; Twilio retry sends nothing more', async () => {
  const f = fakeAdmin(row());
  const sent: string[] = [];
  const send = async (_to: string, body: string, _mid: string) => { sent.push(body); return { ok: true, sid: 'SMcopy', status: 'accepted', errorCode: null, errorMessage: null }; };
  await sendNoLinkCopy(f.admin, 'SMorig', 'undelivered', '30007', send);
  await sendNoLinkCopy(f.admin, 'SMorig', 'undelivered', '30007', send);   // Twilio retries the callback
  assertEquals(sent, [NO_LINK_BODY.CHECK_IN_PASS]);
  assertEquals(f.inserted.length, 1);
  assertEquals([f.inserted[0].idempotency_key, f.inserted[0].template_key, f.inserted[0].passenger_id], ['nolink:orig-1', 'CHECK_IN_PASS_NOLINK', 7]);
  assertEquals(f.rpcs[0].p_status, 'accepted');
  assertEquals(f.updates.map((u) => [u.id, u.resolution]), [['orig-1', 'acknowledged']]);
});

Deno.test('copy refused by Twilio → stored as failed, original alert stays open', async () => {
  const f = fakeAdmin(row({ template_key: 'DELIVERED' }));
  await sendNoLinkCopy(f.admin, 'SMorig', 'undelivered', '30007', async () => ({ ok: false, sid: null, status: 'failed', errorCode: '21610', errorMessage: 'opted out' }));
  assertEquals(f.rpcs[0].p_status, 'failed');
  assertEquals(f.updates.length, 0);
});

Deno.test('other errors and delivered texts never touch the DB', async () => {
  const f = fakeAdmin(row());
  let calls = 0;
  await sendNoLinkCopy(f.admin, 'SMx', 'undelivered', '30005', async () => { calls++; return { ok: true, sid: 'x', status: 'accepted', errorCode: null, errorMessage: null }; });
  await sendNoLinkCopy(f.admin, 'SMx', 'delivered', null, async () => { calls++; return { ok: true, sid: 'x', status: 'accepted', errorCode: null, errorMessage: null }; });
  assertEquals([calls, f.inserted.length], [0, 0]);
});

// Fake for passReply: one query (latest no-link copy) + inserts with unique keys + rpc mint / mark.
function passAdmin(copy: Record<string, unknown> | null, token: string | null = 'Ab3dE6gH9jK2mN4pQ', taken: string[] = [], failCode: string | null = null,
  failOn: ((v: Record<string, unknown>) => boolean) | null = null) {
  const inserted: Record<string, unknown>[] = [], rpcs: [string, Record<string, unknown>][] = [], keys = new Set<string>(taken);
  const eventsDeleted: string[] = [];
  let n = 0, clock = Date.now();
  const iso = () => new Date(++clock).toISOString();
  const seedInbound = (sid: string, ageMs: number, phone = '+15615550100') => {
    keys.add(sid);
    const row = { id: 'seed-' + sid, direction: 'inbound', body: 'PASS', phone_e164: phone, provider_message_sid: sid,
      created_at: new Date(Date.now() - ageMs).toISOString(), read_at: new Date(Date.now() - ageMs).toISOString() };
    inserted.push(row);
    return row;
  };
  // deno-lint-ignore no-explicit-any
  const query = (table: string): any => {
    const f: Record<string, unknown> = {}, g: Record<string, string> = {};
    let upd: Record<string, unknown> | null = null;
    const find = () => {
      if (upd) {   // compare-and-set: every eq/is filter must match
        const r = inserted.find((x) => x.id === f.id && (f.read_at === null ? x.read_at == null : x.read_at === f.read_at));
        if (!r) return null;
        Object.assign(r, upd); return { id: r.id };
      }
      if (f.provider_message_sid) {
        const r = inserted.find((x) => x.provider_message_sid === f.provider_message_sid && x.direction === 'inbound');
        return r ? { id: r.id, created_at: r.created_at, read_at: r.read_at } : null;
      }
      if (f.template_key === 'PASS_REPLY') {
        const r = inserted.find((x) => x.template_key === 'PASS_REPLY' && x.phone_e164 === f.phone_e164 && String(x.created_at) >= g.created_at);
        return r ? { id: r.id } : null;
      }
      return copy;
    };
    const q = {
      select: () => q, in: () => q, order: () => q, limit: () => q,
      eq: (c: string, v: unknown) => { f[c] = v; return q; },
      is: (c: string, v: unknown) => { f[c] = v; return q; },
      gte: (c: string, v: string) => { g[c] = v; return q; },
      maybeSingle: async () => ({ data: find() }),
      update: (v: Record<string, unknown>) => { upd = v; return q; },
      insert: (v: Record<string, unknown>) => {
        if (failOn?.(v)) throw new Error('crash');
        const key = String(v.idempotency_key || v.provider_message_sid);
        const dup = keys.has(key), id = 'row-' + (++n);
        if (!dup && !failCode) { keys.add(key); inserted.push({ ...v, id, created_at: iso() }); }
        const res = failCode ? { data: null, error: { code: failCode } } : dup ? { data: null, error: { code: '23505' } } : { data: { id }, error: null };
        return Object.assign(Promise.resolve(res), { select: () => ({ maybeSingle: async () => res }) });
      },
      delete: () => ({ eq: async (_c: string, id: string) => {
        if (table === 'airvalet_alert_events') { eventsDeleted.push(id); return { error: null }; }
        const i = inserted.findIndex((r) => r.id === id);
        if (i >= 0) { const r = inserted.splice(i, 1)[0]; keys.delete(String(r.idempotency_key || r.provider_message_sid)); }
        return { error: null };
      } }),
    };
    return q;
  };
  const admin = {
    from: (t: string) => query(t),
    rpc: async (fn: string, a: Record<string, unknown>) => { rpcs.push([fn, a]); return { data: fn === 'airvalet_pass_mint' ? token : null, error: null }; },
  };
  return { admin, inserted, rpcs, eventsDeleted, seedInbound };
}
const BASE = 'https://airvalet.farberos.com/p/';
const okSend = (sent: string[]) => async (_to: string, body: string) => { sent.push(body); return { ok: true, sid: 'SMr', status: 'accepted', errorCode: null, errorMessage: null }; };

Deno.test('PASS word: only the word itself', () => {
  assertEquals(['PASS', 'pass', ' Pass. ', 'pass!'].map(isPassWord), [true, true, true, true]);
  assertEquals(['passport', 'my pass please', 'STOP', ''].map(isPassWord), [false, false, false, false]);
});

Deno.test('reply PASS after a blocked link → fresh /p/ link, PASS stored as read; a 4th PASS goes to the Inbox', async () => {
  const f = passAdmin({ id: 'copy-1', passenger_id: 7, ticket_snapshot: '1116-6', message_type: 'CHECK_IN' });
  const sent: string[] = [];
  assertEquals(await passReply(f.admin, '+15615550100', 'SMin1', BASE, okSend(sent)), true);
  assertEquals(sent, [passReplyBody(BASE + 'Ab3dE6gH9jK2mN4pQ')]);
  assertEquals(sent[0], 'Makers Air Valet: Here is your valet pass: https://airvalet.farberos.com/p/Ab3dE6gH9jK2mN4pQ');
  assertEquals(f.inserted.map((r) => [r.direction, r.template_key ?? r.body]), [['inbound', 'PASS'], ['outbound', 'PASS_REPLY']]);
  assertEquals(String(f.inserted[1].body).includes('Ab3dE6'), false);           // the token never stored in clear
  assertEquals(f.rpcs.map((r) => r[0]), ['airvalet_pass_mint', 'airvalet_sms_mark_result']);
  // Owner 12/09 ("opção 1 no PASS"): up to 3 answers per text; the 4th PASS is a normal Inbox reply.
  assertEquals(await passReply(f.admin, '+15615550100', 'SMin2', BASE, okSend(sent)), true);
  assertEquals(await passReply(f.admin, '+15615550100', 'SMin3', BASE, okSend(sent)), true);
  assertEquals(await passReply(f.admin, '+15615550100', 'SMin4', BASE, okSend(sent)), false);
  assertEquals(sent.length, 3);
  assertEquals(f.inserted.filter((r) => r.template_key === 'PASS_REPLY').map((r) => r.idempotency_key),
    ['passreply:copy-1', 'passreply:copy-1:2', 'passreply:copy-1:3']);
  // The 4th PASS is not kept as answered: the webhook records it as a normal (unread) reply.
  assertEquals(f.inserted.filter((r) => r.direction === 'inbound').map((r) => r.provider_message_sid), ['SMin1', 'SMin2', 'SMin3']);
});

Deno.test('Twilio retries the same PASS (same MessageSid) → answered once: 1 link, 1 text', async () => {
  const f = passAdmin({ id: 'copy-1', passenger_id: 7, ticket_snapshot: '1116-6', message_type: 'CHECK_IN' });
  const sent: string[] = [];
  assertEquals(await passReply(f.admin, '+15615550100', 'SMsame', BASE, okSend(sent)), true);
  assertEquals(await passReply(f.admin, '+15615550100', 'SMsame', BASE, okSend(sent)), true);   // claimed: no Inbox copy either
  assertEquals(await Promise.all([1, 2].map(() => passReply(f.admin, '+15615550100', 'SMsame', BASE, okSend(sent)))), [true, true]);
  assertEquals([sent.length, f.rpcs.filter((x) => x[0] === 'airvalet_pass_mint').length], [1, 1]);
  assertEquals(f.inserted.filter((r) => r.template_key === 'PASS_REPLY').length, 1);
});

Deno.test('concurrent first delivery + retry of the same PASS → one answer', async () => {
  const f = passAdmin({ id: 'copy-1', passenger_id: 7, ticket_snapshot: '1116-6', message_type: 'CHECK_IN' });
  const sent: string[] = [];
  await Promise.all(['SMx', 'SMx', 'SMx'].map((sid) => passReply(f.admin, '+15615550100', sid, BASE, okSend(sent), undefined, 50)));
  assertEquals(sent.length, 1);
});

const COPY = { id: 'copy-1', passenger_id: 7, ticket_snapshot: '1116-6', message_type: 'CHECK_IN' };

Deno.test('first attempt died after storing the PASS (no slot taken) → the Twilio retry answers it, once', async () => {
  const f = passAdmin(COPY);
  f.seedInbound('SMc', 10_000);                        // stored 10 s ago, never answered
  const sent: string[] = [];
  assertEquals(await passReply(f.admin, '+15615550100', 'SMc', BASE, okSend(sent)), true);
  assertEquals(sent.length, 1);
  assertEquals(f.inserted.filter((r) => r.provider_message_sid === 'SMc').length, 1);   // the same stored PASS
  // a further retry finds the answer → nothing more
  assertEquals(await passReply(f.admin, '+15615550100', 'SMc', BASE, okSend(sent)), true);
  assertEquals(sent.length, 1);
});

Deno.test('retry right after a death (PASS stored < grace) waits the grace, then answers', async () => {
  const f = passAdmin(COPY);
  f.seedInbound('SMy', 0);
  const sent: string[] = [];
  assertEquals(await passReply(f.admin, '+15615550100', 'SMy', BASE, okSend(sent), undefined, 60), true);
  assertEquals(sent.length, 1);
});

Deno.test('two retries at once after a death → one answer (read_at compare-and-set)', async () => {
  const f = passAdmin(COPY);
  f.seedInbound('SMd', 10_000);
  const sent: string[] = [];
  assertEquals(await Promise.all([1, 2, 3].map(() => passReply(f.admin, '+15615550100', 'SMd', BASE, okSend(sent)))), [true, true, true]);
  assertEquals(sent.length, 1);
});

Deno.test('error after storing the PASS, before a slot → PASS removed (+ its alert event): the webhook records it for staff', async () => {
  const f = passAdmin(COPY, 'Ab3dE6gH9jK2mN4pQ', [], null, (v) => v.template_key === 'PASS_REPLY');
  const sent: string[] = [];
  assertEquals(await passReply(f.admin, '+15615550100', 'SMe', BASE, okSend(sent)), false);
  assertEquals([sent.length, f.inserted.length, f.eventsDeleted], [0, 0, ['row-1']]);
});

Deno.test('4th PASS → its stored row and alert event are removed (no orphan alert)', async () => {
  const f = passAdmin(COPY, 'Ab3dE6gH9jK2mN4pQ', ['passreply:copy-1', 'passreply:copy-1:2', 'passreply:copy-1:3']);
  assertEquals(await passReply(f.admin, '+15615550100', 'SM4', BASE, okSend([])), false);
  assertEquals([f.inserted.length, f.eventsDeleted], [0, ['row-1']]);
});

const failSend = (status: string) => async () => ({ ok: false, sid: null, status, errorCode: '30003', errorMessage: 'x' });

Deno.test('PASS reply definitely not sent → the new link is undone (restore), the guest keeps the old one', async () => {
  const f = passAdmin({ id: 'copy-1', passenger_id: 7, ticket_snapshot: '1116-6', message_type: 'CHECK_IN' });
  assertEquals(await passReply(f.admin, '+15615550100', 'SMf', BASE, failSend('failed')), true);
  assertEquals(f.rpcs.map((r) => r[0]), ['airvalet_pass_mint', 'airvalet_sms_mark_result', 'airvalet_pass_restore_after_failed_send']);
  assertEquals(f.rpcs[2][1], { p_passenger_id: 7, p_token: 'Ab3dE6gH9jK2mN4pQ' });
});

Deno.test('PASS reply with an unknown outcome (send_unknown, may have arrived) → the link is kept', async () => {
  const f = passAdmin({ id: 'copy-1', passenger_id: 7, ticket_snapshot: '1116-6', message_type: 'CHECK_IN' });
  assertEquals(await passReply(f.admin, '+15615550100', 'SMu', BASE, failSend('send_unknown')), true);
  assertEquals(f.rpcs.map((r) => r[0]), ['airvalet_pass_mint', 'airvalet_sms_mark_result']);
});

Deno.test('PASS reply keys: slot 1 is the pre-12/09 key, then :2 and :3', () => {
  assertEquals(passReplyKeys('c9'), ['passreply:c9', 'passreply:c9:2', 'passreply:c9:3']);
});

Deno.test('a text answered once before the change (old key taken) gets 2 more answers', async () => {
  const f = passAdmin({ id: 'copy-1', passenger_id: 7, ticket_snapshot: '1116-6', message_type: 'CHECK_IN' }, 'Ab3dE6gH9jK2mN4pQ', ['passreply:copy-1']);
  const sent: string[] = [];
  const r = [];
  for (const sid of ['a', 'b', 'c']) r.push(await passReply(f.admin, '+15615550100', sid, BASE, okSend(sent)));
  assertEquals([r, sent.length], [[true, true, false], 2]);
});

Deno.test('concurrent PASS replies (5 at once) → exactly 3 links sent, 2 go to the Inbox', async () => {
  const f = passAdmin({ id: 'copy-1', passenger_id: 7, ticket_snapshot: '1116-6', message_type: 'CHECK_IN' });
  const sent: string[] = [];
  const r = await Promise.all(['s1', 's2', 's3', 's4', 's5'].map((sid) => passReply(f.admin, '+15615550100', sid, BASE, okSend(sent))));
  assertEquals([r.filter(Boolean).length, sent.length], [3, 3]);
  assertEquals(f.rpcs.filter((x) => x[0] === 'airvalet_pass_mint').length, 3);
  assertEquals(new Set(f.inserted.filter((x) => x.template_key === 'PASS_REPLY').map((x) => x.idempotency_key)).size, 3);
});

Deno.test('an insert error other than "slot taken" never tries more slots or mints', async () => {
  const f = passAdmin({ id: 'copy-1', passenger_id: 7, ticket_snapshot: '1116-6', message_type: 'CHECK_IN' }, 'Ab3dE6gH9jK2mN4pQ', [], '42501');
  const sent: string[] = [];
  assertEquals(await passReply(f.admin, '+15615550100', 'SMin', BASE, okSend(sent)), false);
  assertEquals([sent.length, f.rpcs.length], [0, 0]);
});

Deno.test('PASS from a phone whose link was never blocked → normal Inbox (no link rotated)', async () => {
  const f = passAdmin(null);
  const sent: string[] = [];
  assertEquals(await passReply(f.admin, '+15615550100', 'SMin', BASE, okSend(sent)), false);
  assertEquals([sent.length, f.rpcs.length, f.inserted.length], [0, 0, 0]);
});

Deno.test('no link available (car archived) → reply marked failed, nothing sent', async () => {
  const f = passAdmin({ id: 'copy-1', passenger_id: 7, ticket_snapshot: '1116-6', message_type: 'CHECK_IN' }, null);
  const sent: string[] = [];
  assertEquals(await passReply(f.admin, '+15615550100', 'SMin', BASE, okSend(sent)), true);
  assertEquals(sent.length, 0);
  assertEquals(f.rpcs[1][1].p_error_code, 'PASS_LINK_UNAVAILABLE');
});

Deno.test('option 2: the check-in text asks for PASS, so its PASS reply gets the link', async () => {
  const { PASS_ASKING_KEYS } = await import('./link-fallback.ts');
  assertEquals(PASS_ASKING_KEYS.includes('CHECK_IN_ASK_PASS'), true);
});
