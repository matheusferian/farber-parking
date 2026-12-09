// Owner 2026-11-17 (option 1): since 11/14 a carrier blocks (Twilio 30007, "carrier filtered") about 1 in 5
// texts that carry the valet pass link, while every text WITHOUT a link still arrives — even to the same phones
// that got the link before. Links now go as /p/<token> (same as the approved A2P sample). When a link text still
// comes back 30007, the guest automatically gets the text WITHOUT the link, asking to reply PASS; the reply PASS
// gets the link right away (a reply in a conversation the guest started). The blocked alert is closed once the
// no-link copy is accepted; if a copy fails it raises its own alert as usual.

import { countSegments, SENDER } from './templates.ts';

// Template keys that carry the pass link → the same text without it (GSM-7, 1 segment each).
export const NO_LINK_BODY: Record<string, string> = {
  CHECK_IN_PASS: `${SENDER}: Your car is checked in. Reply PASS to get your valet pass link. Msg & data rates may apply. Reply HELP for help, STOP to opt out.`,
  DELIVERED: `${SENDER}: Your car has been delivered. Thank you for choosing us! Reply PASS to see your valet pass.`,
};
export const NO_LINK_VERSION = 'nolink-2026-12-09-makers';

export type BlockedRow = {
  id: string; direction: string; template_key: string | null; message_type: string | null; body: string | null;
  passenger_id: number | null; ticket_snapshot: string | null; phone_e164: string; status: string;
};

// Which blocked text gets a no-link copy (pure: tested without Twilio).
export function noLinkCopyFor(errorCode: string | null, status: string, row: BlockedRow | null): string | null {
  if (errorCode !== '30007' || status !== 'undelivered' || !row || row.direction !== 'outbound') return null;
  const body = NO_LINK_BODY[row.template_key || ''];
  if (!body || !/https?:\/\//.test(row.body || '')) return null;
  return body;
}

type Send = (to: string, body: string, messageId: string) => Promise<{ ok: boolean; sid: string | null; status: string; errorCode: string | null; errorMessage: string | null }>;

// deno-lint-ignore no-explicit-any
export async function sendNoLinkCopy(admin: any, sid: string, status: string, errorCode: string | null, send: Send, log?: (e: string, d: Record<string, unknown>) => void): Promise<void> {
  try {
    if (errorCode !== '30007' || status !== 'undelivered') return;
    const { data: row } = await admin.from('airvalet_sms_messages')
      .select('id,direction,template_key,message_type,body,passenger_id,ticket_snapshot,phone_e164,status')
      .eq('provider_message_sid', sid).maybeSingle();
    const body = noLinkCopyFor(errorCode, status, row);
    if (!body) return;
    // One copy per blocked text: the unique idempotency key stops Twilio callback retries from sending twice.
    const { data: ins, error } = await admin.from('airvalet_sms_messages').insert({
      direction: 'outbound', passenger_id: row.passenger_id, ticket_snapshot: row.ticket_snapshot, phone_e164: row.phone_e164,
      message_type: row.message_type, template_key: row.template_key + '_NOLINK', template_version: NO_LINK_VERSION,
      body, segments: countSegments(body), provider: 'twilio', status: 'pending', idempotency_key: 'nolink:' + row.id,
      sent_by_name: 'Auto (link blocked)',
    }).select('id').maybeSingle();
    if (error || !ins?.id) { log?.('sms.nolink_skip', { code: error?.code || 'none' }); return; }
    const out = await send(row.phone_e164, body, ins.id);
    await admin.rpc('airvalet_sms_mark_result', {
      p_message_id: ins.id, p_status: out.status, p_provider_message_sid: out.sid, p_messaging_service_sid: null,
      p_error_code: out.errorCode, p_error_message: out.errorMessage, p_attempts: 1,
    });
    if (out.ok) {
      await admin.from('airvalet_sms_messages').update({ resolved_at: new Date().toISOString(), resolution: 'acknowledged' })
        .eq('id', row.id).is('resolved_at', null);
    }
    log?.('sms.nolink_sent', { original: row.id, copy: ins.id, ok: out.ok });
  } catch {
    log?.('sms.nolink_error', {});
  }
}

// ── Reply PASS → the link ─────────────────────────────────────────────────────────────────────────────
export const isPassWord = (body: string) => /^\s*pass\W*$/i.test(String(body || ''));
export const passReplyBody = (link: string) => `${SENDER}: Here is your valet pass: ${link}`;
const PASS_WINDOW_DAYS = 14;
// Texts that ask the guest to reply PASS: the no-link copies of a blocked text + the check-in text (option 2).
// RETURN_CHECK_ASK_PASS joins with 20261175 (return check), under its own owner OK.
// TODO(owner OK pending): add the planned "1 h before the return" text's template key here once it exists.
export const PASS_ASKING_KEYS = ['CHECK_IN_PASS_NOLINK', 'DELIVERED_NOLINK', 'CHECK_IN_ASK_PASS'];
// Owner 2026-12-09 ("opção 1 no PASS"): each text asking for PASS is answered up to 3 times (a guest may
// reply PASS twice); a new link no longer kills the old one (20261177: up to 3 active links per passenger).
// Slot 1 keeps the old key, so a text already answered before this change counts as answered once.
export const PASS_REPLIES_PER_TEXT = 3;
// A retried PASS (same MessageSid) whose first attempt took no slot within this time died before answering.
export const PASS_RETRY_GRACE_MS = 3000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const passReplyKeys = (copyId: string) =>
  Array.from({ length: PASS_REPLIES_PER_TEXT }, (_, i) => 'passreply:' + copyId + (i ? ':' + (i + 1) : ''));

// Only a phone that got a text asking for PASS in the last 14 days, up to 3 times per such text; after that
// the PASS goes to the Inbox as any other reply.
// deno-lint-ignore no-explicit-any
export async function passReply(admin: any, fromE164: string, sid: string, passBaseUrl: string, send: Send,
  log?: (e: string, d: Record<string, unknown>) => void, graceMs = PASS_RETRY_GRACE_MS): Promise<boolean> {
  let claimed: string | null = null, slot = false;
  try {
    const since = new Date(Date.now() - PASS_WINDOW_DAYS * 86400_000).toISOString();
    const { data: copy } = await admin.from('airvalet_sms_messages')
      .select('id,passenger_id,ticket_snapshot,message_type')
      .eq('direction', 'outbound').eq('phone_e164', fromE164).in('template_key', PASS_ASKING_KEYS).gte('created_at', since)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!copy?.passenger_id) return false;
    // Critic 12/09 (Twilio webhook retry): the guest's PASS is stored FIRST, keyed by its MessageSid (unique). A
    // retried webhook (same MessageSid) hits that key and stops here: no second slot, link or text. The PASS shows
    // in the Inbox conversation, already read (the link answers it; no staff alert).
    let { data: inb, error: inbErr } = await admin.from('airvalet_sms_messages').insert({
      direction: 'inbound', passenger_id: copy.passenger_id, ticket_snapshot: copy.ticket_snapshot, phone_e164: fromE164,
      message_type: 'INBOUND', body: 'PASS', provider: 'twilio', provider_message_sid: sid, status: 'received',
      match_method: 'last_outbound', received_at: new Date().toISOString(), read_at: new Date().toISOString(),
    }).select('id').maybeSingle();
    if (inbErr?.code === '23505') {
      // Critic v5: the first attempt may have died after storing the PASS and before taking a slot (no answer,
      // no staff alert: the PASS is stored as read). It takes the slot right after storing the PASS, so after
      // graceMs with no PASS_REPLY since that PASS it is dead: this retry answers. One retry only (read_at CAS).
      inb = await passRetryClaim(admin, fromE164, sid, graceMs);
      if (!inb?.id) { log?.('sms.pass_reply_retry', { copy: copy.id }); return true; }
      inbErr = null;
      log?.('sms.pass_reply_recover', { copy: copy.id });
    }
    claimed = inb?.id ?? null;
    if (inbErr || !inb?.id) { log?.('sms.pass_reply_skip', { code: inbErr?.code || 'none' }); return false; }
    const placeholder = passReplyBody(passBaseUrl + '*'.repeat(17));
    // The unique idempotency key takes the first free slot: concurrent PASS replies (or Twilio retries) never
    // get more than PASS_REPLIES_PER_TEXT answers for one text.
    // deno-lint-ignore no-explicit-any
    let ins: any = null, lastCode = 'none';
    for (const key of passReplyKeys(copy.id)) {
      const { data, error } = await admin.from('airvalet_sms_messages').insert({
        direction: 'outbound', passenger_id: copy.passenger_id, ticket_snapshot: copy.ticket_snapshot, phone_e164: fromE164,
        message_type: copy.message_type, template_key: 'PASS_REPLY', template_version: NO_LINK_VERSION,
        body: placeholder, segments: countSegments(placeholder), provider: 'twilio', status: 'pending',
        idempotency_key: key, sent_by_name: 'Auto (reply PASS)',
      }).select('id').maybeSingle();
      if (!error && data?.id) { ins = data; slot = true; break; }
      lastCode = error?.code || 'none';
      if (lastCode !== '23505') break;   // only "slot taken" tries the next slot
    }
    // Already answered 3 times (or the insert failed) → the normal Inbox path: the stored PASS is removed so the
    // webhook records it as any other reply (unread, staff alerted).
    if (!ins?.id) {
      // Its alert event goes too (the webhook's own row brings a new one; the banner reads unread messages only).
      await admin.from('airvalet_alert_events').delete().eq('ref_id', inb.id);
      await admin.from('airvalet_sms_messages').delete().eq('id', inb.id);
      log?.('sms.pass_reply_skip', { code: lastCode });
      return false;
    }
    const { data: token } = await admin.rpc('airvalet_pass_mint', { p_passenger_id: copy.passenger_id });
    if (!token || !/^[A-Za-z0-9]{17}$/.test(String(token))) {
      await admin.rpc('airvalet_sms_mark_result', { p_message_id: ins.id, p_status: 'failed', p_provider_message_sid: null,
        p_messaging_service_sid: null, p_error_code: 'PASS_LINK_UNAVAILABLE', p_error_message: 'passenger link not available', p_attempts: 0 });
      log?.('sms.pass_reply_no_link', { copy: copy.id });
      return true;
    }
    const out = await send(fromE164, passReplyBody(passBaseUrl + token), ins.id);
    await admin.rpc('airvalet_sms_mark_result', {
      p_message_id: ins.id, p_status: out.status, p_provider_message_sid: out.sid, p_messaging_service_sid: null,
      p_error_code: out.errorCode, p_error_message: out.errorMessage, p_attempts: 1,
    });
    // Critic 12/09: definitely not sent (not send_unknown) → the new link dies and, if it pushed out the guest's
    // oldest link, that one comes back (same as service.ts for every other text with a link).
    if (out.status === 'failed') {
      try { await admin.rpc('airvalet_pass_restore_after_failed_send', { p_passenger_id: copy.passenger_id, p_token: token }); }
      catch { log?.('sms.pass_reply_restore_failed', { copy: copy.id }); }
    }
    log?.('sms.pass_reply_sent', { copy: copy.id, reply: ins.id, ok: out.ok });
    return true;
  } catch {
    log?.('sms.pass_reply_error', {});
    // Stored the PASS but took no slot → remove it, so the webhook records it as a normal (unread) reply.
    if (claimed && !slot) {
      try {
        await admin.from('airvalet_alert_events').delete().eq('ref_id', claimed);
        await admin.from('airvalet_sms_messages').delete().eq('id', claimed);
      } catch { /* the Twilio retry (same MessageSid) still recovers it */ }
    }
    return false;
  }
}

// The stored PASS with this MessageSid, if its first attempt never took a slot and this call wins it; else null.
// deno-lint-ignore no-explicit-any
async function passRetryClaim(admin: any, fromE164: string, sid: string, graceMs: number): Promise<{ id: string } | null> {
  const { data: prev } = await admin.from('airvalet_sms_messages').select('id,created_at,read_at')
    .eq('provider_message_sid', sid).eq('direction', 'inbound').maybeSingle();
  if (!prev?.id || !prev.created_at) return null;
  const answered = async () => {
    const { data } = await admin.from('airvalet_sms_messages').select('id')
      .eq('direction', 'outbound').eq('phone_e164', fromE164).eq('template_key', 'PASS_REPLY')
      .gte('created_at', prev.created_at).limit(1).maybeSingle();
    return !!data?.id;
  };
  if (await answered()) return null;
  const wait = graceMs - (Date.now() - Date.parse(prev.created_at));
  if (wait > 0) { await sleep(wait); if (await answered()) return null; }
  // Compare-and-set on read_at: of two retries at once, only one answers.
  let q = admin.from('airvalet_sms_messages').update({ read_at: new Date().toISOString() }).eq('id', prev.id);
  q = prev.read_at ? q.eq('read_at', prev.read_at) : q.is('read_at', null);
  const { data: won } = await q.select('id').maybeSingle();
  return won?.id ? { id: won.id } : null;
}
