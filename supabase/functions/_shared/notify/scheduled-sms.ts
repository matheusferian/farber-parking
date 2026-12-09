// Scheduled guest texts (owner 2026-12-06, a guest's case): a text the owner approved, sent by the SERVER at a set
// time — runs inside the staff-alert REMINDERS tick (pg_cron, every minute), never on the Mac.
// Each due row of airvalet_sms_scheduled goes through sendAirValetSms (type REPLY) with the device saved on the
// row, so consent, opt-out, approved device, rate limits, the inbox and the status callback all apply as usual.
// A car already delivered (or archived) is skipped — except the delivered text (VEHICLE_DELIVERED), which may first
// deliver the car at Customs (deliver_at_customs). Never throws.

import { readSmsConfig } from '../sms/config.ts';
import { MockProvider, TwilioProvider } from '../sms/provider.ts';
import { sendAirValetSms, type SendResult } from '../sms/service.ts';
import { supabaseSmsStore } from '../sms/supabase-store.ts';

// deno-lint-ignore no-explicit-any
type Db = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: any }>; from(t: string): any };
export type ScheduledRow = { id: number; passenger_id: number; body: string | null; device_key_hash: string; created_by: string; created_by_name: string | null;
  message_type?: string; deliver_at_customs?: boolean };
export type SendOne = (row: ScheduledRow) => Promise<SendResult>;
type Log = (event: string, data: Record<string, unknown>) => void;

const GONE = ['DELIVERED', 'ARCHIVED'];

export function scheduledSenderFromEnv(dbIn: unknown, get: (k: string) => string | undefined, log?: Log): SendOne {
  const db = dbIn as Db;
  const cfg = readSmsConfig(get);
  const provider = cfg.mode === 'allowlist' || cfg.mode === 'live' ? new TwilioProvider({ ...cfg.twilio!, timeoutMs: 10_000 }) : new MockProvider();
  const deps = {
    mode: cfg.mode, store: supabaseSmsStore(db), provider, allowlist: cfg.allowlist, passBaseUrl: cfg.passBaseUrl,
    statusCallbackUrl: provider.name === 'twilio' ? `${cfg.publicFunctionsUrl}/twilio-status-callback` : undefined, log,
  };
  // VEHICLE_DELIVERED (pass link + Gratuity) keeps its usual one-per-car key, so it never goes twice even if staff
  // also delivered the car in the app.
  return (row) => sendAirValetSms(deps, row.message_type === 'VEHICLE_DELIVERED'
    ? { passengerId: Number(row.passenger_id), type: 'VEHICLE_DELIVERED',
        actor: { userId: row.created_by, role: 'ADMIN', name: row.created_by_name || 'Scheduled' }, deviceKeyHash: row.device_key_hash }
    : { passengerId: Number(row.passenger_id), type: 'REPLY', eventRef: `sched-${row.id}`, customBody: row.body ?? '',
        actor: { userId: row.created_by, role: 'ADMIN', name: row.created_by_name || 'Scheduled' }, deviceKeyHash: row.device_key_hash });
}

// Returns how many texts the provider accepted.
export async function sendScheduledSms(dbIn: unknown, send: SendOne, log: Log = () => {}): Promise<number> {
  const db = dbIn as Db;
  let rows: ScheduledRow[] = [];
  try {
    const { data, error } = await db.rpc('airvalet_sms_scheduled_claim', {});
    if (error || !Array.isArray(data)) return 0;
    rows = data;
  } catch { return 0; }
  let sent = 0;
  for (const row of rows) {
    const finish = async (status: string, result: Record<string, unknown>) => {
      try { await db.from('airvalet_sms_scheduled').update({ status, result, done_at: new Date().toISOString() }).eq('id', row.id); } catch { /* logged below */ }
      log('sms.scheduled', { id: row.id, status, code: result.code ?? null });
    };
    try {
      const { data: p } = await db.from('passengers').select('status').eq('id', row.passenger_id).maybeSingle();
      if (!p) { await finish('skipped', { code: 'NO_PASSENGER' }); continue; }
      const delivered = row.message_type === 'VEHICLE_DELIVERED';
      if (!delivered && GONE.includes(String(p.status || '').toUpperCase())) { await finish('skipped', { code: 'CAR_DELIVERED' }); continue; }
      // Delivered text: deliver at Customs first when asked (only if staff have not already).
      if (delivered && row.deliver_at_customs && !GONE.includes(String(p.status || '').toUpperCase())) {
        const { error } = await db.rpc('airvalet_sms_scheduled_deliver', { p_id: row.id });
        if (error) { await finish('failed', { code: 'DELIVER_FAILED' }); continue; }
      }
      const r = await send(row);
      if (r.ok) sent++;
      await finish(r.ok ? 'sent' : 'failed', { status: r.status, sid: r.sid ?? null, message_id: r.messageId ?? null, code: r.error?.code ?? null });
    } catch (e) {
      await finish('failed', { code: 'INTERNAL', error: (e as Error)?.name || 'Error' });
    }
  }
  return sent;
}
