// backend/src/services/whatsappCloud.service.js
// Sends the queued customer messages through Meta's WhatsApp Cloud API, and handles what Meta
// reports back (delivered, read, failed, and a customer replying STOP).
//
// Needs these environment variables (set in Render, never in the code):
//   WHATSAPP_CLOUD_TOKEN           the permanent token of the "dsr-sender" system user
//   WHATSAPP_PHONE_NUMBER_ID       the sender number's ID
//   WHATSAPP_MODE                  off | test | approval | live   (see utils/whatsapp.js)
// Optional:
//   WHATSAPP_WEBHOOK_VERIFY_TOKEN  the private word typed into Meta when the webhook is added
//   WHATSAPP_APP_SECRET            if set, every webhook call is checked against Meta's signature
//   WHATSAPP_TEMPLATE_NAME         default pas_shipment_update
//   WHATSAPP_TEMPLATE_LANG         default en
//   WHATSAPP_GRAPH_VERSION         default v23.0
//   WHATSAPP_SEND_FROM / _TO       sending hours in India time, default 9 to 19 (Monday to Saturday)
const crypto = require('crypto');
const prisma = require('../utils/prisma');
const { TEMPLATE_NAME, getMode, normalizeNumber } = require('../utils/whatsapp');

const MAX_TRIES = 3;
const BATCH = 20;
const STOP_WORDS = ['stop', 'stop all', 'unsubscribe', 'cancel', 'opt out', 'optout'];
const START_WORDS = ['start', 'subscribe', 'unstop'];

const graphUrl = () => `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || 'v23.0'}`;
const isConfigured = () => !!(process.env.WHATSAPP_CLOUD_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Sends only between WHATSAPP_SEND_FROM and WHATSAPP_SEND_TO (India time, default 9 to 19), Monday to Saturday.
function insideSendingHours(now = new Date()) {
  const from = parseInt(process.env.WHATSAPP_SEND_FROM, 10);
  const to = parseInt(process.env.WHATSAPP_SEND_TO, 10);
  const ist = new Date(now.getTime() + 330 * 60000);
  if (ist.getUTCDay() === 0) return false;
  const hour = ist.getUTCHours();
  return hour >= (Number.isFinite(from) ? from : 9) && hour < (Number.isFinite(to) ? to : 19);
}

// Meta errors that are worth trying again later (busy, rate limit); everything else will not fix itself.
const RETRY_CODES = new Set([1, 2, 4, 17, 80007, 130429, 131056, 133016]);

// Sends one approved-template message. Never throws: returns { ok, id } or { ok, error, retry }.
async function sendTemplate(to, vars) {
  if (!isConfigured()) return { ok: false, retry: false, error: 'WhatsApp is not set up on the server (token or phone number ID missing)' };
  try {
    const res = await fetch(`${graphUrl()}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_CLOUD_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: TEMPLATE_NAME,
          language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' },
          components: [{ type: 'body', parameters: vars.map((text) => ({ type: 'text', text: String(text) })) }],
        },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.messages && data.messages[0] && data.messages[0].id) return { ok: true, id: data.messages[0].id };
    const e = data.error || {};
    const detail = (e.error_data && e.error_data.details) || e.message || `HTTP ${res.status}`;
    return { ok: false, retry: res.status >= 500 || RETRY_CODES.has(e.code), error: `${e.code ? `(${e.code}) ` : ''}${detail}`.slice(0, 300) };
  } catch (err) {
    return { ok: false, retry: true, error: `Could not reach WhatsApp: ${err.message}`.slice(0, 300) };
  }
}

// ─── Sender: runs every 30 seconds from server.js ───
let sweeping = false;
async function runSenderSweep() {
  const mode = getMode();
  if ((mode !== 'approval' && mode !== 'live') || sweeping) return;
  if (!isConfigured() || !insideSendingHours()) return;
  sweeping = true;
  try {
    // a message picked up but never finished (server restarted mid-send) goes back in the line
    await prisma.whatsappMessage.updateMany({
      where: { status: 'SENDING', claimedAt: { lt: new Date(Date.now() - 10 * 60000) } },
      data: { status: 'APPROVED' },
    });

    for (let i = 0; i < BATCH; i++) {
      const next = await prisma.whatsappMessage.findFirst({ where: { status: 'APPROVED' }, orderBy: { createdAt: 'asc' } });
      if (!next) break;
      const claimed = await prisma.whatsappMessage.updateMany({
        where: { id: next.id, status: 'APPROVED' },
        data: { status: 'SENDING', claimedAt: new Date(), attempts: { increment: 1 } },
      });
      if (claimed.count !== 1) continue;

      // Rows made before the template was introduced have no values to send, so they are never sent.
      if (!Array.isArray(next.vars) || next.vars.length !== 9) {
        await prisma.whatsappMessage.update({ where: { id: next.id }, data: { status: 'SKIPPED', error: 'Old message format, not sent' } });
        continue;
      }
      // Re-check the STOP list at the moment of sending, not only when it was queued.
      const stopped = await prisma.whatsappOptOut.findUnique({ where: { number: next.toNumber } });
      if (stopped) {
        await prisma.whatsappMessage.update({ where: { id: next.id }, data: { status: 'SKIPPED', error: 'Customer opted out' } });
        continue;
      }

      const out = await sendTemplate(next.toNumber, next.vars);
      if (out.ok) {
        await prisma.whatsappMessage.update({
          where: { id: next.id },
          data: { status: 'SENT', sentAt: new Date(), waMessageId: out.id, deliveryState: 'sent', error: null },
        });
      } else {
        const giveUp = !out.retry || next.attempts + 1 >= MAX_TRIES;
        await prisma.whatsappMessage.update({ where: { id: next.id }, data: { status: giveUp ? 'FAILED' : 'APPROVED', error: out.error } });
        if (out.retry && !giveUp) break; // Meta is busy; wait for the next round instead of hammering it
      }
      await sleep(300);
    }
  } catch (err) {
    console.error('[WHATSAPP] sender sweep failed:', err.message);
  } finally {
    sweeping = false;
  }
}

// ─── Webhook: what Meta tells us ───

function signatureOk(req) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return true; // not switched on
  const got = String(req.headers['x-hub-signature-256'] || '');
  const want = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody || Buffer.alloc(0)).digest('hex');
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function applyStatus(st) {
  const state = String(st.status || '').toLowerCase(); // sent, delivered, read, failed
  if (!st.id || !state) return;
  const when = st.timestamp ? new Date(Number(st.timestamp) * 1000) : new Date();
  const err = Array.isArray(st.errors) && st.errors[0] ? st.errors[0] : null;
  const errText = err ? `(${err.code}) ${(err.error_data && err.error_data.details) || err.title || err.message || 'Not delivered'}`.slice(0, 300) : null;

  // Meta can report "sent" after "delivered" when calls arrive out of order; never step backwards.
  const rank = { sent: 1, delivered: 2, read: 3 };
  const rows = await prisma.whatsappMessage.findMany({ where: { waMessageId: st.id }, select: { id: true, deliveryState: true } });
  for (const row of rows) {
    if (state !== 'failed' && (rank[row.deliveryState] || 0) >= (rank[state] || 0)) continue;
    const data = { deliveryState: state };
    if (state === 'delivered') data.deliveredAt = when;
    if (state === 'read') { data.readAt = when; data.deliveredAt = when; }
    if (state === 'failed') { data.status = 'FAILED'; data.error = errText || 'Not delivered'; }
    await prisma.whatsappMessage.update({ where: { id: row.id }, data });
  }
  const tests = await prisma.whatsappTestSend.findMany({ where: { waMessageId: st.id }, select: { id: true, deliveryState: true } });
  for (const t of tests) {
    if (state !== 'failed' && (rank[t.deliveryState] || 0) >= (rank[state] || 0)) continue;
    await prisma.whatsappTestSend.update({ where: { id: t.id }, data: { deliveryState: state, ...(state === 'failed' ? { error: errText || 'Not delivered' } : {}) } });
  }
}

async function applyReply(msg, contacts) {
  const number = normalizeNumber(msg.from || (contacts && contacts[0] && contacts[0].wa_id));
  if (!number) return; // with usernames switched on Meta may not send a number
  const text = String((msg.text && msg.text.body) || (msg.button && msg.button.text) || '').trim().toLowerCase();
  if (STOP_WORDS.includes(text)) {
    await prisma.whatsappOptOut.upsert({ where: { number }, update: {}, create: { number } });
    const out = await prisma.whatsappMessage.updateMany({
      where: { toNumber: number, status: { in: ['PENDING_APPROVAL', 'APPROVED'] } },
      data: { status: 'SKIPPED', error: 'Customer opted out' },
    });
    console.log(`[WHATSAPP] ${number} replied STOP (${out.count} waiting message(s) cancelled)`);
  } else if (START_WORDS.includes(text)) {
    await prisma.whatsappOptOut.deleteMany({ where: { number } });
    console.log(`[WHATSAPP] ${number} replied START (opted back in)`);
  }
}

async function handleWebhookBody(body) {
  if (!body || body.object !== 'whatsapp_business_account') return;
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const st of value.statuses || []) {
        try { await applyStatus(st); } catch (err) { console.error('[WHATSAPP] status update failed:', err.message); }
      }
      for (const msg of value.messages || []) {
        try { await applyReply(msg, value.contacts); } catch (err) { console.error('[WHATSAPP] reply handling failed:', err.message); }
      }
    }
  }
}

module.exports = { isConfigured, insideSendingHours, sendTemplate, runSenderSweep, signatureOk, handleWebhookBody };
