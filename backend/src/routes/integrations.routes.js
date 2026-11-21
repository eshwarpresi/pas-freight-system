// backend/src/routes/integrations.routes.js
// Server-to-server links from PAS Freight's other software into the DSR.
// Protected by a secret key (env QUOTE_API_KEY) sent in the "x-api-key" header.
//
// POST /api/integrations/quotation/nominated
//   Called by the Quotation software when a customer NOMINATES. Creates the shipment in the DSR
//   (stage "Nomination") with every detail already filled in, so nobody re-types it.
//   Safe to call twice for the same quote — the second call returns the existing shipment.
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const prisma = require('../utils/prisma');

function keyOk(req) {
  const expected = process.env.QUOTE_API_KEY || '';
  const got = String(req.headers['x-api-key'] || '');
  if (!expected || expected.length < 16) return false; // not configured → closed
  const a = Buffer.from(got), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const hits = new Map(); // 600 calls / 10 min per IP (whole office shares one IP)
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 600000);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 2000) hits.clear();
  return arr.length > 600;
}

const s = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());
const n = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };
const i = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) ? x : null; };
const d = (v) => { if (!v) return null; const x = new Date(v); return isNaN(x) ? null : x; };

// Same shared-counter rule as "Generate reference number" (skips numbers ending in 3 or 7).
async function nextRefNo(prefix, initials) {
  const code = String(prefix || '').trim().toUpperCase();
  const ini = String(initials || '').trim().toUpperCase();
  if (!code || !ini) return null;
  const [p, a] = await Promise.all([
    prisma.referencePrefix.findUnique({ where: { code } }),
    prisma.referenceInitial.findUnique({ where: { code: ini } }),
  ]);
  if (!p || !a) return null;
  await prisma.referenceCounter.upsert({ where: { id: 'global' }, update: {}, create: { id: 'global', value: 0 } });
  let value;
  for (;;) {
    const u = await prisma.referenceCounter.update({ where: { id: 'global' }, data: { value: { increment: 1 } } });
    const last = u.value % 10;
    if (last !== 3 && last !== 7) { value = u.value; break; }
  }
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
  const yy = String(ist.getUTCFullYear()).slice(-2);
  return `${code}${yy}${String(value).padStart(4, '0')}-${ini}`;
}

router.post('/quotation/nominated', async (req, res) => {
  try {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip;
    if (limited(ip)) return res.status(429).json({ status: 'error', message: 'Too many requests' });
    if (!keyOk(req)) return res.status(401).json({ status: 'error', message: 'Invalid or missing API key' });

    const b = req.body || {};
    const quoteNo = s(b.quoteNo);
    if (!quoteNo) return res.status(400).json({ status: 'error', message: 'quoteNo is required' });
    const tag = `[QUOTE:${quoteNo}]`;

    // Already created for this quote? return it (no duplicates on double click / retry)
    const existing = await prisma.shipment.findFirst({
      where: { remarks: { contains: tag }, isDeleted: false },
      select: { id: true, refNo: true },
    });
    if (existing) return res.json({ status: 'success', duplicate: true, data: { id: existing.id, refNo: existing.refNo } });

    // Reference number: PAS-style if prefix+initials given and valid, else the quote number
    let refNo = await nextRefNo(b.prefix, b.initials);
    const refFromQuote = !refNo;
    if (!refNo) refNo = quoteNo;

    // Owner of the shipment = the salesperson, if their email matches a DSR user
    let owner = null;
    if (s(b.createdByEmail)) {
      owner = await prisma.user.findFirst({ where: { email: { equals: s(b.createdByEmail), mode: 'insensitive' } }, select: { id: true, name: true, email: true } });
    }
    const createdByName = owner?.name || s(b.createdByName) || 'Quotation system';

    const shipment = await prisma.shipment.create({
      data: {
        refNo,
        currentStatus: 'ENQUIRY',
        shipmentStage: 'Nomination',
        shipmentType: s(b.shipmentType),
        importExport: s(b.importExport),
        remarks: `${tag} Created automatically from quotation ${quoteNo} on nomination.${s(b.remarks) ? ' ' + s(b.remarks) : ''}`,
        createdById: owner?.id || null,
        createdByName,
        freightForwarding: {
          create: {
            enquiryDate: d(b.enquiryDate) || new Date(),
            customerName: s(b.customerName),
            shipperName: s(b.shipperName),
            consigneeName: s(b.consigneeName),
            agent: s(b.agent),
            fromLocation: s(b.fromLocation),
            toLocation: s(b.toLocation),
            portLocation: s(b.portLocation),
            terms: s(b.terms),
            commodityName: s(b.commodityName),
            noOfPackages: i(b.noOfPackages),
            packageType: s(b.packageType),
            grossWeight: n(b.grossWeight),
            weight: n(b.weight),
            cbm: n(b.cbm),
            containerType: s(b.containerType),
            noOfContainers: i(b.noOfContainers),
            notificationEmail: s(b.notificationEmail),
            sellingRate: n(b.sellingRate),
            nominationDate: new Date(),
            autoEmailEnabled: false,
          },
        },
        statusHistory: { create: { status: 'ENQUIRY', remarks: `Nominated — created from quotation ${quoteNo}`, changedBy: createdByName } },
      },
      select: { id: true, refNo: true },
    });

    await recompute(shipment.id);
    refreshCaches();
    res.status(201).json({ status: 'success', duplicate: false, refNumberFromQuote: refFromQuote, data: shipment });
  } catch (err) {
    console.error('Quotation integration failed:', err);
    res.status(500).json({ status: 'error', message: 'Could not create the shipment' });
  }
});


// ─── Shipment already created in the DSR (normal flow: Enquiry → DSR shipment → Quotation → Nomination) ───
const guard = (req, res) => {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip;
  if (limited(ip)) { res.status(429).json({ status: 'error', message: 'Too many requests' }); return false; }
  if (!keyOk(req)) { res.status(401).json({ status: 'error', message: 'Invalid or missing API key' }); return false; }
  return true;
};
const REF_SELECT = { id: true, refNo: true, shipmentType: true, importExport: true, shipmentStage: true, currentStatus: true, remarks: true, freightForwarding: true };
// Exact reference first; if none, a reference that STARTS WITH what was typed (so PPI260506 finds PPI260506-RS)
const findByRef = async (ref) => {
  const q = String(ref || '').trim();
  let sh = await prisma.shipment.findFirst({
    where: { refNo: { equals: q, mode: 'insensitive' }, isDeleted: false },
    orderBy: { createdAt: 'desc' }, select: REF_SELECT,
  });
  if (!sh && q.length >= 8) {
    sh = await prisma.shipment.findFirst({
      where: { refNo: { startsWith: q, mode: 'insensitive' }, isDeleted: false },
      orderBy: { createdAt: 'desc' }, select: REF_SELECT,
    });
  }
  return sh;
};
const ymd = (v) => { if (!v) return null; const x = new Date(v); return isNaN(x) ? null : x.toISOString().slice(0, 10); };
// Moves the shipment's STATUS (not just the stage) using the DSR's own rule, same as saving it in the app
const recompute = async (id) => {
  try { await require('../controllers/freightForwarding.controller').recomputeCurrentStatus(id); } catch (e) { console.error('recompute failed:', e.message); }
};
const refreshCaches = () => {
  try { require('../controllers/freightForwarding.controller').clearStatsCache(); } catch (e) {}
  try { require('../services/reminders.service').clearOverviewCache(); } catch (e) {}
};
// Change log (who changed what). The same record the DSR keeps for edits made in the app; it never stops a save.
// `who` is a person's name or the name of the other program that made the change.
const snap = (id) => require('../controllers/freightForwarding.controller').snapshotForLog(id);
const logIt = (id, before, who, opts) => {
  const source = opts && opts.source ? opts.source : (/mail/i.test(who || '') ? 'MAIL_FILL' : 'SYSTEM');
  return require('../controllers/freightForwarding.controller').logChanges({ user: { name: who } }, id, before, { ...opts, source, changedByName: who });
};

// Quotation software asks: "give me the details of this DSR reference" (to pre-fill a quotation)
router.get('/shipment/:ref', async (req, res) => {
  try {
    if (!guard(req, res)) return;
    if (String(req.params.ref || '').trim().length < 5) return res.status(400).json({ status: 'error', message: 'Enter the full reference number' });
    const sh = await findByRef(req.params.ref);
    if (!sh) return res.status(404).json({ status: 'error', message: 'No shipment with this reference in the DSR' });
    const f = sh.freightForwarding || {};
    const isExport = String(sh.importExport || '').toLowerCase() === 'export';
    res.json({
      status: 'success',
      data: {
        refNo: sh.refNo,
        stage: sh.shipmentStage || 'Enquiry',
        shipmentType: sh.shipmentType, importExport: sh.importExport,
        customerName: f.customerName || (isExport ? f.shipperName : f.consigneeName) || null,
        shipperName: f.shipperName || null, consigneeName: f.consigneeName || null,
        fromLocation: f.fromLocation || null, toLocation: f.toLocation || null,
        terms: f.terms || null, commodityName: f.commodityName || null,
        noOfPackages: f.noOfPackages ?? null,
        grossWeight: f.grossWeight == null ? null : Number(f.grossWeight),
        weight: f.weight == null ? null : Number(f.weight),
        cbm: f.cbm == null ? null : Number(f.cbm),
        containerType: f.containerType || null, noOfContainers: f.noOfContainers ?? null,
        // used by the CAN / Freight Certificate software
        packageType: f.packageType || null, portLocation: f.portLocation || null,
        mawb: f.mawb || null, hawb: f.hawb || null,
        etd: ymd(f.etd), eta: ymd(f.eta),
        quotedCharges: f.quotedCharges || null,
      },
    });
  } catch (err) {
    console.error('Integration lookup failed:', err);
    res.status(500).json({ status: 'error', message: 'Lookup failed' });
  }
});

// Charge lines from the quotation → stored on the shipment, picked up later by the CAN software
const cleanCharges = (arr) => {
  if (!Array.isArray(arr)) return null;
  const str = (v, n) => String(v === undefined || v === null ? '' : v).trim().slice(0, n);
  const num2 = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? String(Math.round(x * 100) / 100) : ''; };
  const lines = arr.slice(0, 60).map((l) => ({
    particulars: str(l && l.particulars, 120).toUpperCase(),
    currency: str(l && l.currency, 8).toUpperCase() || 'INR',
    rate: num2(l && l.rate), unit: num2(l && l.unit) || '1', total: num2(l && l.total),
    roe: num2(l && l.roe) || '1', netCost: num2(l && l.netCost),
  })).filter((l) => l.particulars);
  return lines;
};

// Quotation software tells the DSR: quotation sent ("Quoted") / customer nominated ("Nomination"),
// and optionally sends back details entered in the quotation:
//   updates: { fromLocation, toLocation, terms, commodityName, noOfPackages, grossWeight, weight, cbm }
//   - fields that are EMPTY in the DSR are filled in;
//   - fields that already have a value are only replaced when overwrite === true.
// "stage" is optional (omit it to send details only).
const UPDATE_FIELDS = {
  fromLocation: s, toLocation: s, terms: (v) => (s(v) ? s(v).toUpperCase() : null), commodityName: s,
  noOfPackages: i, grossWeight: n, weight: n, cbm: n,
};
router.post('/shipment/:ref/stage', async (req, res) => {
  try {
    if (!guard(req, res)) return;
    const stage = req.body?.stage ? String(req.body.stage) : '';
    if (stage && !['Quoted', 'Nomination', 'Lost'].includes(stage)) return res.status(400).json({ status: 'error', message: 'stage must be Quoted, Nomination or Lost' });
    const quoteNo = s(req.body?.quoteNo);
    // Who is telling us (shown in the history). The Quotation software sends nothing here; the mailer sends
    // by: 'Customer mail' and a short note saying which mail it was.
    const by = s(req.body?.by) ? s(req.body.by).slice(0, 40) : 'Quotation software';
    const note = s(req.body?.note) ? s(req.body.note).slice(0, 300) : null;
    const sh = await findByRef(req.params.ref);
    if (!sh) return res.status(404).json({ status: 'error', message: 'No shipment with this reference in the DSR' });
    const before = await snap(sh.id);

    // LOST: the customer did not take the quotation → the shipment is cancelled in the DSR.
    // Only allowed while it is still at enquiry / quoted / nomination (never cancels a shipment that is already moving).
    if (stage === 'Lost') {
      const cur = sh.shipmentStage || 'Enquiry';
      if (cur === 'Cancelled' || sh.currentStatus === 'CANCELLED') {
        return res.json({ status: 'success', data: { refNo: sh.refNo, stage: 'Cancelled', moved: false, applied: [], skipped: [], note: 'already cancelled' } });
      }
      if (!['Enquiry', 'Quoted', 'Nomination'].includes(cur)) {
        return res.json({ status: 'success', data: { refNo: sh.refNo, stage: cur, moved: false, applied: [], skipped: [], blocked: `Shipment is already at "${cur}" — not cancelled automatically. Cancel it in the DSR if needed.` } });
      }
      const reason = s(req.body?.reason);
      await prisma.shipment.update({
        where: { id: sh.id },
        data: {
          shipmentStage: 'Cancelled',
          currentStatus: 'CANCELLED',
          statusHistory: { create: { status: 'CANCELLED', remarks: `Quotation${quoteNo ? ' ' + quoteNo : ''} lost — shipment cancelled${reason ? ' (' + reason + ')' : ''}`, changedBy: 'Quotation software' } },
        },
      });
      await logIt(sh.id, before, by, { withStatus: true, note: `Quotation${quoteNo ? ' ' + quoteNo : ''} lost${reason ? ': ' + reason : ''}` });
      refreshCaches();
      return res.json({ status: 'success', data: { refNo: sh.refNo, stage: 'Cancelled', moved: true, applied: [], skipped: [] } });
    }

    // Quotation set back to Sent/Won after being Lost → re-open the cancelled shipment
    let reopened = false;
    if (stage && (sh.shipmentStage === 'Cancelled' || sh.currentStatus === 'CANCELLED')) {
      await prisma.shipment.update({ where: { id: sh.id }, data: { shipmentStage: 'Enquiry', currentStatus: 'ENQUIRY' } });
      sh.shipmentStage = 'Enquiry'; sh.currentStatus = 'ENQUIRY'; reopened = true;
    }

    // 1) details coming back from the quotation
    const ff = sh.freightForwarding || null;
    const overwrite = req.body?.overwrite === true;
    const applied = [], skipped = [], ffData = {};
    const upd = req.body?.updates && typeof req.body.updates === 'object' ? req.body.updates : {};
    if (ff) {
      for (const key of Object.keys(UPDATE_FIELDS)) {
        if (!(key in upd)) continue;
        const val = UPDATE_FIELDS[key](upd[key]);
        if (val === null || val === undefined) continue;
        const cur = ff[key];
        const empty = cur === null || cur === undefined || cur === '';
        if (empty || overwrite) { ffData[key] = val; applied.push(key); } else skipped.push(key);
      }
    }

    // 2) stage (only moves forward)
    let moved = false, finalStage = sh.shipmentStage || '';
    const data = {};
    const notes = [];
    if (stage) {
      // "Rates Requested" comes before Quoted, so a shipment sitting there can move on too
      const allowedFrom = stage === 'Quoted' ? ['', 'Enquiry', 'Rates Requested'] : ['', 'Enquiry', 'Rates Requested', 'Quoted'];
      moved = allowedFrom.includes(finalStage);
      if (moved) { data.shipmentStage = stage; finalStage = stage; }
      if (reopened) notes.push('Shipment re-opened (quotation status changed back from Lost)');
      notes.push(stage === 'Quoted'
        ? `Quotation${quoteNo ? ' ' + quoteNo : ''} prepared and sent`
        : `Customer nominated${quoteNo ? ' (quotation ' + quoteNo + ')' : ''}${note ? ' - ' + note : ''}`);
    }
    if (applied.length) notes.push(`Details updated from quotation${quoteNo ? ' ' + quoteNo : ''}: ${applied.join(', ')}`);

    // charge lines from the quotation (replaces the previous version — the quotation is the source)
    if (ff && Array.isArray(req.body?.charges)) {
      const lines = cleanCharges(req.body.charges);
      if (lines) {
        ffData.quotedCharges = lines.length ? { quoteNo: quoteNo || null, savedAt: new Date().toISOString(), lines } : null;
        applied.push('charges');
      }
    }
    // A nomination also stamps the Nomination date (if empty) so the status moves to "Nominated"
    if (stage === 'Nomination' && ff && !ff.nominationDate) ffData.nominationDate = new Date();
    if (Object.keys(ffData).length) {
      if (ffData.quotedCharges === null) ffData.quotedCharges = require('@prisma/client').Prisma.DbNull;
      await prisma.freightForwarding.update({ where: { shipmentId: sh.id }, data: ffData });
    }
    if (notes.length || Object.keys(data).length) {
      await prisma.shipment.update({
        where: { id: sh.id },
        data: {
          ...data,
          statusHistory: { create: notes.map((r) => ({ status: sh.currentStatus || 'ENQUIRY', remarks: r, changedBy: by })) },
        },
      });
    }
    await recompute(sh.id);
    await logIt(sh.id, before, by, { withStatus: reopened, note: note || (quoteNo ? `Quotation ${quoteNo}` : null) });
    refreshCaches();
    res.json({ status: 'success', data: { refNo: sh.refNo, stage: finalStage, moved, applied, skipped } });
  } catch (err) {
    console.error('Integration stage update failed:', err);
    res.status(500).json({ status: 'error', message: 'Could not update the shipment' });
  }
});

// CAN / Freight Certificate software tells the DSR: "CAN (or Freight Certificate) prepared for this shipment".
//   body: { docType: 'CAN' | 'FREIGHT CERTIFICATE', jobNo, preparedBy, updates: { mawb, hawb, etd, eta } }
// Only EMPTY DSR fields are filled (the DSR stays the master). A history line is added so the team and
// the tracking page can see that the document was prepared.
router.post('/shipment/:ref/document', async (req, res) => {
  try {
    if (!guard(req, res)) return;
    const sh = await findByRef(req.params.ref);
    if (!sh) return res.status(404).json({ status: 'error', message: 'No shipment with this reference in the DSR' });
    const before = await snap(sh.id);
    const isFC = /freight/i.test(String(req.body?.docType || ''));
    const label = isFC ? 'Freight Certificate' : 'CAN';
    const jobNo = s(req.body?.jobNo);
    const by = s(req.body?.preparedBy);
    const upd = req.body?.updates && typeof req.body.updates === 'object' ? req.body.updates : {};
    const ff = sh.freightForwarding || null;
    const applied = [], ffData = {};
    if (ff) {
      const map = {
        mawb: s, hawb: s, etd: d, eta: d,
        shipperName: s, consigneeName: s, fromLocation: s, portLocation: s, commodityName: s,
        noOfPackages: i, grossWeight: n, weight: n, cbm: n,
      };
      for (const key of Object.keys(map)) {
        if (!(key in upd)) continue;
        const val = map[key](upd[key]);
        if (val === null || val === undefined) continue;
        const cur = ff[key];
        if (cur === null || cur === undefined || cur === '') { ffData[key] = val; applied.push(key); }
      }
    }
    if (Object.keys(ffData).length) await prisma.freightForwarding.update({ where: { shipmentId: sh.id }, data: ffData });
    const notes = [`${label} prepared${jobNo ? ' (Job No ' + jobNo + ')' : ''}${by ? ' by ' + by : ''}`];
    if (applied.length) notes.push(`Details filled from ${label} software: ${applied.join(', ')}`);
    await prisma.shipment.update({
      where: { id: sh.id },
      data: { statusHistory: { create: notes.map((r) => ({ status: sh.currentStatus || 'ENQUIRY', remarks: r, changedBy: 'CAN/FC software' })) } },
    });
    await recompute(sh.id);
    await logIt(sh.id, before, 'CAN/FC software', { note: `${label} prepared${jobNo ? ' (Job No ' + jobNo + ')' : ''}` });
    refreshCaches();
    res.json({ status: 'success', data: { refNo: sh.refNo, applied } });
  } catch (err) {
    console.error('Integration document update failed:', err);
    res.status(500).json({ status: 'error', message: 'Could not update the shipment' });
  }
});

// The mailer (bulk email software) tells the DSR: "a rate request for this shipment was sent".
//   body: { count, by, byEmail, lists: [..], attachments }
// A history line is added so the whole team can see who asked which agents, and when.
router.post('/shipment/:ref/rate-request', async (req, res) => {
  try {
    if (!guard(req, res)) return;
    const sh = await findByRef(req.params.ref);
    if (!sh) return res.status(404).json({ status: 'error', message: 'No shipment with this reference in the DSR' });
    const before = await snap(sh.id);
    const count = Math.max(0, parseInt(req.body?.count, 10) || 0);
    const by = s(req.body?.by) || 'Mailer';
    const lists = Array.isArray(req.body?.lists) ? req.body.lists.map((x) => s(x)).filter(Boolean).slice(0, 12) : [];
    const att = parseInt(req.body?.attachments, 10) || 0;
    const remarks = `Rate request sent to ${count} agent${count === 1 ? '' : 's'}${lists.length ? ' (' + lists.join(', ') + ')' : ''}${att ? ' with ' + att + ' attachment' + (att > 1 ? 's' : '') : ''}`;
    // Stage moves to "Rates Requested" — only from Enquiry / blank; never pulls back a shipment that is already further along
    const stageNow = String(sh.shipmentStage || '').trim();
    const moveStage = !stageNow || stageNow === 'Enquiry';
    await prisma.shipment.update({
      where: { id: sh.id },
      data: {
        ...(moveStage ? { shipmentStage: 'Rates Requested' } : {}),
        statusHistory: { create: { status: 'RATE_REQUEST', remarks: remarks + (moveStage ? ' — stage set to Rates Requested' : ''), changedBy: by } },
      },
    });
    await recompute(sh.id);
    await logIt(sh.id, before, by, { source: by === 'Mailer' ? 'SYSTEM' : 'USER', note: remarks });
    refreshCaches();
    res.json({ status: 'success', data: { refNo: sh.refNo } });
  } catch (err) {
    console.error('Integration rate-request note failed:', err);
    res.status(500).json({ status: 'error', message: 'Could not update the shipment' });
  }
});

// ─── Mail filler: the mailer reads a shipment's mail thread and fills in what is still empty ───
// The Backlog Clean-up import already knows the rules (fill EMPTY fields only, check every date and number,
// stay silent towards the customer), so the mail filler goes through that same code instead of a second copy.
const freightCtl = () => require('../controllers/freightForwarding.controller');
const clean = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// Nominated, still-open shipments that are missing something, a page at a time.
//   GET /fill/queue?limit=20&after=<last id from the previous page>   ->   { items: [...], next: <id or null> }
router.get('/fill/queue', async (req, res) => {
  try {
    if (!guard(req, res)) return;
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    let cursor = s(req.query.after);
    const items = [];
    let exhausted = false;
    while (items.length < limit && !exhausted) {
      const page = await prisma.shipment.findMany({
        where: {
          isDeleted: false, isArchived: false, NOT: { currentStatus: 'CANCELLED' },
          freightForwarding: { is: { nominationDate: { not: null } } },
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: 'asc' }, take: 100,
        select: { id: true, refNo: true, shipmentType: true, importExport: true, freightForwarding: true, cha: true, accounts: true },
      });
      if (page.length < 100) exhausted = true;
      for (const sh of page) {
        cursor = sh.id;
        const missing = freightCtl().getMissingFields(sh);
        if (!missing.length) continue;
        const f = sh.freightForwarding || {};
        items.push({
          id: sh.id, refNo: sh.refNo, shipmentType: sh.shipmentType || '', importExport: sh.importExport === 'Export' ? 'Export' : 'Import',
          customer: f.customerName || f.consigneeName || f.shipperName || '', missing,
        });
        if (items.length >= limit) { exhausted = false; break; }
      }
    }
    res.json({ status: 'success', data: { items, next: exhausted ? null : cursor } });
  } catch (err) {
    console.error('Fill queue failed:', err);
    res.status(500).json({ status: 'error', message: 'Could not load the list' });
  }
});

// The mailer sends what it found:  { id, fields: { checklistDate: "07-11-2026" }, evidence: { checklistDate: "..." }, apply: true|false }
// apply:false only checks (nothing is saved). Existing values are never replaced.
router.post('/shipment/:ref/fill', async (req, res) => {
  try {
    if (!guard(req, res)) return;
    const sh = s(req.body?.id) ? { id: s(req.body.id) } : await findByRef(req.params.ref);
    if (!sh) return res.status(404).json({ status: 'error', message: 'No shipment with this reference in the DSR' });
    const fields = req.body?.fields && typeof req.body.fields === 'object' ? req.body.fields : {};
    const evidence = req.body?.evidence && typeof req.body.evidence === 'object' ? req.body.evidence : {};
    const apply = req.body?.apply === true;
    const actor = 'Customer mail';
    // What the change log shows for each value: the mail it was read from, quoted
    const notes = {};
    for (const key of Object.keys(fields)) notes[key] = ('Customer mail' + (evidence[key] ? ': "' + clean(evidence[key], 200) + '"' : '')).slice(0, 300);

    const out = await new Promise((resolve, reject) => {
      const fakeReq = { body: { rows: [{ id: sh.id, fields }], apply }, user: { name: actor }, changeLog: { source: 'MAIL_FILL', note: 'Customer mail', notes, changedByName: 'Auto-fill' } };
      const fakeRes = { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve({ code: this.code, body: j }); } };
      Promise.resolve(freightCtl().importBacklog(fakeReq, fakeRes)).catch(reject);
    });
    const row = out.body?.data?.results?.[0];
    if (out.code !== 200 || !row) return res.status(502).json({ status: 'error', message: 'The fill check did not run' });

    // One plain history line that says where each value came from
    if (apply && row.saved && row.updates.length) {
      const parts = row.updates.map((u) => `${u.label} ${u.value}${evidence[u.key] ? ' ("' + clean(evidence[u.key], 120) + '")' : ''}`);
      await prisma.statusHistory.create({
        data: { shipmentId: sh.id, status: 'DATA_IMPORT', remarks: ('Filled from customer mail: ' + parts.join('; ')).slice(0, 900), changedBy: actor },
      });
    }
    res.json({ status: 'success', data: { applied: apply && !!row.saved, updates: row.updates, issues: row.issues, state: row.status } });
  } catch (err) {
    console.error('Mail fill failed:', err);
    res.status(500).json({ status: 'error', message: 'Could not fill the shipment' });
  }
});

module.exports = router;