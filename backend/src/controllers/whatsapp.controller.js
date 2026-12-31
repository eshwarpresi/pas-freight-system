// backend/src/controllers/whatsapp.controller.js
// Admin (signed-in staff): list the queue, approve, skip, retry, team contacts, test message.
// Meta webhook: delivery reports and STOP replies (no login; checked by the verify word / signature).
const prisma = require('../utils/prisma');
const { normalizeNumber, getMode, getTeamContacts, buildVars, renderBody, TEAMS, TEMPLATE_NAME } = require('../utils/whatsapp');
const cloud = require('../services/whatsappCloud.service');

const actor = (req) => (req.user && (req.user.name || req.user.email)) || 'admin';
const ids = (v) => (Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : []);

// Approving what goes to customers is an admin job.
async function adminOnly(req, res) {
  const me = req.user && req.user.id ? await prisma.user.findUnique({ where: { id: req.user.id }, select: { role: true } }) : null;
  if (me && me.role === 'ADMIN') return true;
  res.status(403).json({ status: 'error', message: 'Only admins can manage WhatsApp messages' });
  return false;
}

// ─── ADMIN: the queue ───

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

// PUT /whatsapp/messages/:id   body: { body }
// Customer messages now go out through a template Meta has approved, so the words are fixed: only the
// values change, and they come from the shipment. A message that cannot be sent as it is gets skipped.
const editMessage = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    const row = await prisma.whatsappMessage.findUnique({ where: { id: req.params.id }, select: { vars: true } });
    if (row && row.vars) {
      return res.status(409).json({ status: 'error', message: 'This message uses the approved WhatsApp template, so its text cannot be edited. Correct the shipment details, or skip this message.' });
    }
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

// ─── ADMIN: status, team contacts, test message ───

// GET /whatsapp/status
const getStatus = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    res.json({
      status: 'success',
      data: {
        mode: getMode(),
        configured: cloud.isConfigured(),
        template: TEMPLATE_NAME,
        sendingNow: cloud.insideSendingHours(),
      },
    });
  } catch (err) {
    console.error('getStatus failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed to load the WhatsApp status' });
  }
};

// GET /whatsapp/contacts
const getContacts = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    res.json({ status: 'success', data: await getTeamContacts() });
  } catch (err) {
    console.error('getContacts failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed to load the team contacts' });
  }
};

// PUT /whatsapp/contacts   body: { FF: { phone, email }, CHA: { ... }, ACCOUNTS: { ... } }
const saveContacts = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    const body = req.body || {};
    const next = {};
    for (const team of TEAMS) {
      const c = body[team] || {};
      const phone = String(c.phone || '').trim();
      const email = String(c.email || '').trim().toLowerCase();
      if (phone && !/^[0-9+()\-\s/]{6,40}$/.test(phone)) return res.status(400).json({ status: 'error', message: `The ${team} phone number does not look right` });
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ status: 'error', message: `The ${team} email does not look right` });
      next[team] = { phone: phone || null, email: email || null };
    }
    for (const team of TEAMS) {
      await prisma.whatsappTeamContact.upsert({
        where: { team },
        update: { ...next[team], updatedBy: actor(req) },
        create: { team, ...next[team], updatedBy: actor(req) },
      });
    }
    res.json({ status: 'success', data: await getTeamContacts() });
  } catch (err) {
    console.error('saveContacts failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed to save the team contacts' });
  }
};

// POST /whatsapp/test   body: { number, name }
// Sends the approved template once, with sample shipment details, to the number typed in.
const sendTest = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    if (getMode() === 'off') return res.status(409).json({ status: 'error', message: 'WhatsApp is switched off. Set WHATSAPP_MODE to test in Render first.' });
    if (!cloud.isConfigured()) return res.status(409).json({ status: 'error', message: 'WhatsApp is not connected yet: the token or phone number ID is missing in Render.' });

    const number = normalizeNumber(req.body && req.body.number);
    if (!number) return res.status(400).json({ status: 'error', message: 'Please type a valid WhatsApp number' });

    const lastHour = await prisma.whatsappTestSend.count({ where: { createdAt: { gte: new Date(Date.now() - 3600000) } } });
    if (lastHour >= 20) return res.status(429).json({ status: 'error', message: 'Too many test messages in the last hour. Please try again later.' });

    const name = String((req.body && req.body.name) || '').trim().slice(0, 60) || 'Sir';
    const contacts = await getTeamContacts();
    const vars = buildVars('PRE_ALERTS', {
      name, refNo: 'TEST-0001', mode: 'Air', isImport: true, contacts,
      from: 'Shenzhen', to: 'Bengaluru', awb: '618-00000000', packages: 19, weight: 189, location: 'Hong Kong', at: new Date(),
    });

    const out = await cloud.sendTemplate(number, vars);
    const row = await prisma.whatsappTestSend.create({
      data: { toNumber: number, waMessageId: out.ok ? out.id : null, deliveryState: out.ok ? 'sent' : 'failed', error: out.ok ? null : out.error, sentBy: actor(req) },
    });
    if (!out.ok) return res.status(502).json({ status: 'error', message: `WhatsApp did not accept the message: ${out.error}` });
    res.json({ status: 'success', data: { id: row.id, preview: renderBody(vars) } });
  } catch (err) {
    console.error('sendTest failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed to send the test message' });
  }
};

// GET /whatsapp/test/recent
const recentTests = async (req, res) => {
  try {
    if (!(await adminOnly(req, res))) return;
    const rows = await prisma.whatsappTestSend.findMany({ orderBy: { createdAt: 'desc' }, take: 5 });
    res.json({ status: 'success', data: rows });
  } catch (err) {
    console.error('recentTests failed:', err);
    res.status(500).json({ status: 'error', message: 'Failed to load the test messages' });
  }
};

// ─── META WEBHOOK (public; no login) ───

// GET /whatsapp/webhook   Meta calls this once, when the webhook is added, to check the verify word.
const verifyWebhook = (req, res) => {
  const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
  if (expected && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === expected) {
    return res.status(200).send(String(req.query['hub.challenge'] || ''));
  }
  res.sendStatus(403);
};

// POST /whatsapp/webhook   delivery reports and customer replies
const receiveWebhook = (req, res) => {
  if (!cloud.signatureOk(req)) return res.sendStatus(401);
  res.sendStatus(200); // answer Meta straight away; the work happens after
  cloud.handleWebhookBody(req.body).catch((err) => console.error('[WHATSAPP] webhook failed:', err.message));
};

module.exports = {
  listMessages, approveMessages, editMessage, skipMessages, retryMessages,
  getStatus, getContacts, saveContacts, sendTest, recentTests,
  verifyWebhook, receiveWebhook,
};
