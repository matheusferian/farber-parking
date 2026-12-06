import { assertEquals } from 'jsr:@std/assert@1';
import { type ScheduledRow, sendScheduledSms } from './scheduled-sms.ts';

// Fake db: claim returns the given rows; passengers lookup by id; records updates. Synthetic data only.
function fakeDb(rows: ScheduledRow[], cars: Record<number, string | null>, claimError = false) {
  const updates: { id: number; status: string; code: unknown }[] = [];
  const db = {
    rpc: (fn: string) => Promise.resolve(fn === 'airvalet_sms_scheduled_claim' ? (claimError ? { data: null, error: { code: 'x' } } : { data: rows, error: null }) : { data: null, error: null }),
    from: (t: string) => ({
      select: () => ({ eq: (_c: string, id: number) => ({ maybeSingle: () => Promise.resolve({ data: t === 'passengers' && id in cars ? { status: cars[id] } : null, error: null }) }) }),
      update: (v: { status: string; result: { code?: unknown } }) => ({ eq: (_c: string, id: number) => { updates.push({ id, status: v.status, code: v.result.code ?? null }); return Promise.resolve({ error: null }); } }),
    }),
  };
  return { db, updates };
}
const row = (id: number, passenger_id: number): ScheduledRow => ({ id, passenger_id, body: 'Farber Parking: test text.', device_key_hash: 'a'.repeat(64), created_by: '00000000-0000-0000-0000-000000000001', created_by_name: 'Test' });

Deno.test('scheduled text: sends a due row for a car still here, skips delivered / missing', async () => {
  const { db, updates } = fakeDb([row(1, 10), row(2, 11), row(3, 12)], { 10: 'PENDING', 11: 'DELIVERED' });
  const seen: number[] = [];
  const n = await sendScheduledSms(db, (r) => { seen.push(r.id); return Promise.resolve({ ok: true, status: 'accepted', sid: 'SMx', messageId: 'm1' }); });
  assertEquals(n, 1);
  assertEquals(seen, [1]);
  assertEquals(updates, [{ id: 1, status: 'sent', code: null }, { id: 2, status: 'skipped', code: 'CAR_DELIVERED' }, { id: 3, status: 'skipped', code: 'NO_PASSENGER' }]);
});

Deno.test('scheduled text: a blocked/failed send is marked failed with its code; a throw never escapes', async () => {
  const { db, updates } = fakeDb([row(1, 10), row(2, 10)], { 10: 'NO DATE' });
  let i = 0;
  const n = await sendScheduledSms(db, () => (++i === 1
    ? Promise.resolve({ ok: false, status: 'blocked', error: { code: 'NO_CONSENT', message: '' } })
    : Promise.reject(new Error('boom'))));
  assertEquals(n, 0);
  assertEquals(updates, [{ id: 1, status: 'failed', code: 'NO_CONSENT' }, { id: 2, status: 'failed', code: 'INTERNAL' }]);
});

Deno.test('scheduled text: claim error → nothing sent', async () => {
  const { db, updates } = fakeDb([row(1, 10)], { 10: 'PENDING' }, true);
  assertEquals(await sendScheduledSms(db, () => { throw new Error('must not send'); }), 0);
  assertEquals(updates, []);
});

Deno.test('delivered text: delivers at Customs first when the car is still here, then sends; already delivered → just sends', async () => {
  const calls: string[] = [];
  const { db, updates } = fakeDb([{ ...row(1, 10), body: null, message_type: 'VEHICLE_DELIVERED', deliver_at_customs: true },
    { ...row(2, 11), body: null, message_type: 'VEHICLE_DELIVERED', deliver_at_customs: true }], { 10: 'PENDING', 11: 'DELIVERED' });
  const rpc = db.rpc;
  db.rpc = (fn: string, args?: Record<string, unknown>) => { if (fn === 'airvalet_sms_scheduled_deliver') calls.push('deliver:' + args?.p_id); return rpc(fn); };
  const n = await sendScheduledSms(db, (r) => { calls.push('send:' + r.id); return Promise.resolve({ ok: true, status: 'accepted' }); });
  assertEquals(n, 2);
  assertEquals(calls, ['deliver:1', 'send:1', 'send:2']);
  assertEquals(updates.map((u) => u.status), ['sent', 'sent']);
});
