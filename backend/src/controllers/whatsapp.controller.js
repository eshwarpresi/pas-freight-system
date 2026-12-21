// backend/src/controllers/whatsapp.controller.js
// Two groups of handlers:
//   Admin (signed-in staff)  : list the queue, approve, edit, skip, retry
//   Sender (the office PC)   : fetch the next approved message, report the result, record a STOP reply
const prisma = require('../utils/prisma');
const { normalizeNumber } = require('../utils/whatsapp');

const actor = (req) => (req.user && (req.user.name || req.user.email)) || 'admin';
const ids = (v) => (Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : []);
const MAX_TRIES = 3;

// Approving what goes to customers is an admin job.
async function adminOnly(req, res) {
  const me = req.user && req.user.id ? await prisma.user.findUnique({ where: { id: req.user.id }, select: { role: true } }) : null;
  if (me && me.role === 'ADMIN') return true;
  res.status(403).json({ status: 'error', message: 'Only admins can manage WhatsApp messages' });
  return false;
}

// ─── ADMIN ───

// GET /whatsapp/messages?status=PENDING_APPROVAL
const listMessages = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    const status = String(req.query.status || 'PENDING_APPROVAL').toUpperCase();
    const take = Math.min(parseInt(req.query.limit, 10) || 100, 300);
    const [rows, grouped] = await Promise.all([
      prisma.whatsappMessage.findMany({ where: status === 'ALL' ? {} : { status }, orderBy: { createdAt: 'desc' }, take }),
      prisma.whatsappMessage.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const counts = {};
    for (const g of grouped) counts[g.status] = g._count._all;
    res.json({ status: 'success', data: { rows, counts } });
  } catch (err) {
    console.error('listMessages failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed to load the WhatsApp queue' });
  }
};

// POST /whatsapp/messages/approve   body: { ids: [...] }  or  { all: true }
const approveMessages = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    const where = req.body && req.body.all === true ? { status: 'PENDING_APPROVAL' } : { id: { in: ids(req.body && req.body.ids) }, status: 'PENDING_APPROVAL' };
    const out = await prisma.whatsappMessage.updateMany({ where, data: { status: 'APPROVED', approvedAt: new Date(), approvedBy: actor(req) } });
    res.json({ status: 'success', data: { approved: out.count } });
  } catch (err) {
    console.error('approveMessages failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed to approve' });
  }
};

// PUT /whatsapp/messages/:id   body: { body }   (only before it is picked up)
const editMessage = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    const text = String((req.body && req.body.body) || '').trim();
    if (!text) return res.status(400).json({ status: 'error', message: 'Message cannot be empty' });
    if (text.length > 1000) return res.status(400).json({ status: 'error', message: 'Message is too long' });
    const out = await prisma.whatsappMessage.updateMany({ where: { id: req.params.id, status: { in: ['PENDING_APPROVAL', 'APPROVED', 'FAILED'] } }, data: { body: text } });
    if (!out.count) return res.status(409).json({ status: 'error', message: 'This message can no longer be edited' });
    res.json({ status: 'success' });
  } catch (err) {
    console.error('editMessage failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed to edit' });
  }
};

// POST /whatsapp/messages/skip   body: { ids: [...] }
const skipMessages = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    const out = await prisma.whatsappMessage.updateMany({
      where: { id: { in: ids(req.body && req.body.ids) }, status: { in: ['PENDING_APPROVAL', 'APPROVED', 'FAILED'] } },
      data: { status: 'SKIPPED', error: `Skipped by ${actor(req)}` },
    });
    res.json({ status: 'success', data: { skipped: out.count } });
  } catch (err) {
    console.error('skipMessages failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed to skip' });
  }
};

// POST /whatsapp/messages/retry   body: { ids: [...] }
const retryMessages = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    const out = await prisma.whatsappMessage.updateMany({
      where: { id: { in: ids(req.body && req.body.ids) }, status: 'FAILED' },
      data: { status: 'APPROVED', attempts: 0, error: null },
    });
    res.json({ status: 'success', data: { retried: out.count } });
  } catch (err) {
    console.error('retryMessages failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed to retry' });
  }
};

// ─── SENDER (office PC) ───

// Sends only between WHATSAPP_SEND_FROM and WHATSAPP_SEND_TO (India time, default 9 to 19), Monday to Saturday.
function insideSendingHours(now = new Date()) {
  const from = parseInt(process.env.WHATSAPP_SEND_FROM, 10);
  const to = parseInt(process.env.WHATSAPP_SEND_TO, 10);
  const ist = new Date(now.getTime() + 330 * 60000);
  if (ist.getUTCDay() === 0) return false;
  const hour = ist.getUTCHours();
  return hour >= (Number.isFinite(from) ? from : 9) && hour < (Number.isFinite(to) ? to : 19);
}

// GET /whatsapp/sender/next?slot=2   -> the oldest approved message for that SIM, or nothing
const nextForSender = async (req, res) => {
  try {
    const slot = parseInt(req.query.slot, 10);
    if (!Number.isFinite(slot) || slot < 1) return res.status(400).json({ status: 'error', message: 'slot is required' });
    if (!insideSendingHours()) return res.json({ status: 'success', data: null, reason: 'outside sending hours' });

    // a message the sender picked up but never reported on (PC switched off) goes back in the line
    await prisma.whatsappMessage.updateMany({
      where: { status: 'SENDING', claimedAt: { lt: new Date(Date.now() - 10 * 60000) } },
      data: { status: 'APPROVED' },
    });

    for (let tries = 0; tries < 3; tries++) {
      const next = await prisma.whatsappMessage.findFirst({ where: { status: 'APPROVED', senderSlot: slot }, orderBy: { createdAt: 'asc' } });
      if (!next) return res.json({ status: 'success', data: null });
      const claimed = await prisma.whatsappMessage.updateMany({ where: { id: next.id, status: 'APPROVED' }, data: { status: 'SENDING', claimedAt: new Date(), attempts: { increment: 1 } } });
      if (claimed.count === 1) return res.json({ status: 'success', data: { id: next.id, to: next.toNumber, body: next.body, refNo: next.refNo } });
    }
    res.json({ status: 'success', data: null });
  } catch (err) {
    console.error('nextForSender failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed' });
  }
};

// POST /whatsapp/sender/:id/result   body: { ok: true } or { ok: false, error: "..." }
const reportResult = async (req, res) => {
  try {
    const row = await prisma.whatsappMessage.findUnique({ where: { id: req.params.id } });
    if (!row) return res.status(404).json({ status: 'error', message: 'Message not found' });
    if (req.body && req.body.ok === true) {
      await prisma.whatsappMessage.update({ where: { id: row.id }, data: { status: 'SENT', sentAt: new Date(), error: null } });
    } else {
      const error = String((req.body && req.body.error) || 'Send failed').slice(0, 300);
      await prisma.whatsappMessage.update({ where: { id: row.id }, data: { status: row.attempts >= MAX_TRIES ? 'FAILED' : 'APPROVED', error } });
    }
    res.json({ status: 'success' });
  } catch (err) {
    console.error('reportResult failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed' });
  }
};

// POST /whatsapp/sender/optout   body: { number }   a customer replied STOP
const optOut = async (req, res) => {
  try {
    const number = normalizeNumber(req.body && req.body.number);
    if (!number) return res.status(400).json({ status: 'error', message: 'A valid number is required' });
    await prisma.whatsappOptOut.upsert({ where: { number }, update: {}, create: { number } });
    const out = await prisma.whatsappMessage.updateMany({
      where: { toNumber: number, status: { in: ['PENDING_APPROVAL', 'APPROVED'] } },
      data: { status: 'SKIPPED', error: 'Customer opted out' },
    });
    res.json({ status: 'success', data: { cancelled: out.count } });
  } catch (err) {
    console.error('optOut failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed' });
  }
};

module.exports = { listMessages, approveMessages, editMessage, skipMessages, retryMessages, nextForSender, reportResult, optOut, insideSendingHours };