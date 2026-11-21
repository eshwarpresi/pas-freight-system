const prisma = require('../utils/prisma');
const { sendInvoiceReadyEmail } = require('../utils/emailService'); // ✅ NEW
const { recomputeCurrentStatus, sendInvoiceReadyOnce, tracked } = require('./freightForwarding.controller'); // ✅ NEW — shared dynamic status logic; tracked() records every change in the change log

async function ensureAccounts(shipmentId) {
  const existing = await prisma.accounts.findUnique({ where: { shipmentId } });
  if (!existing) {
    await prisma.shipment.update({ where: { id: shipmentId }, data: { accounts: { create: {} } } });
  }
}

async function getFullShipment(id) {
  return await prisma.shipment.findUnique({
    where: { id },
    include: { freightForwarding: true, cha: true, accounts: true, statusHistory: { orderBy: { createdAt: 'desc' }, take: 20 } }
  });
}

// Same pattern as freightForwarding.controller.js / cha.controller.js —
// resolves the logged-in user's display name for status-history
// attribution.
function actorName(req) {
  return req.user?.name || req.user?.email || null;
}

// ─── ACCOUNTS "HANDLED BY" AUTO-STAMP (NEW) ───
// The first time anyone in Accounts acts on a shipment, this stamps their
// id+name onto the shipment permanently — powers the visible "Accounts:
// <name>" badge and the Team Performance report. Only fires once per
// shipment (checks accountsHandledById is still null), matching the same
// pattern used for Customs in cha.controller.js.
async function stampAccountsHandler(id, req) {
  if (!req.user?.id) return;
  const shipment = await prisma.shipment.findUnique({ where: { id }, select: { accountsHandledById: true } });
  if (shipment && !shipment.accountsHandledById) {
    await prisma.shipment.update({
      where: { id },
      data: { accountsHandledById: req.user.id, accountsHandledByName: actorName(req) }
    });
  }
}

// ─── ARCHIVE ELIGIBILITY CHECK (NEW) ───
// Shared with freightForwarding.controller.js's autoArchiveMatured sweep
// (duplicated rather than imported, to avoid a circular require between
// the two controllers — this is a small pure function, cheap to keep in
// sync). A shipment is only eligible to eventually archive once ALL of
// its required fields are filled in — not just the invoice. Required
// fields differ by shipment type, matching what each type's own create/
// edit form actually collects:
//   - Full Freight shipments: From, To, Terms, Gross Weight, Chargeable
//     Weight, HAWB (Freight) + BOE No or SB No (Customs) + Invoice No +
//     Invoice Date (Accounts)
//   - CHA Only: BOE No or SB No (Customs) + Invoice No + Invoice Date
//     (Accounts) — no Freight-tab fields, since CHA Only's own form
//     never collects From/To/Terms
//   - Transport / DO Release / FF Only: Invoice No + Invoice Date only
//     — these simpler workflows don't have a Customs stage at all
// ✅ UPDATED — matches the same accurate, full field-list criteria used
// in freightForwarding.controller.js's pipeline-stage definitions,
// written as plain boolean checks against one shipment's actual values.
function isArchiveEligible(shipment, debug) {
  const ff = shipment.freightForwarding || {};
  const cha = shipment.cha || {};
  const accounts = shipment.accounts || {};
  const missing = [];

  if (!accounts.invoiceNumber) missing.push('Invoice Number');
  if (!accounts.invoiceDate) missing.push('Invoice Date');
  if (!accounts.sendingDate) missing.push('Invoice Sending Date');
  if (missing.length) { if (debug) console.log(`🔍 ARCHIVE CHECK [${shipment.refNo}] — missing:`, missing); return false; }

  const simpleTypes = ['Transport', 'DO Release', 'FF Only'];
  if (simpleTypes.includes(shipment.shipmentType)) return true;

  const isExport = shipment.importExport === 'Export';
  if (!cha.jobNo) missing.push('Job No');
  if (!cha.checklistDate) missing.push('Checklist Date');
  if (!cha.checklistApprovalDate) missing.push('Checklist Approval Date');
  if (isExport) {
    if (!cha.sbNo) missing.push('SB No');
    if (!cha.sbDate) missing.push('SB Date');
    if (!cha.leoDate) missing.push('LEO Date');
    if (!cha.handOverDate) missing.push('Hand Over Date');
  } else {
    if (!cha.boeNo) missing.push('BOE No');
    if (!cha.boeDate) missing.push('BOE Date');
    if (!cha.oocDate) missing.push('OOC Date');
    if (!cha.gatePassDate) missing.push('Gate Pass Date');
    if (!cha.deliveryDate) missing.push('Delivery Date');
    // Tracking No is optional (see freightForwarding.controller.js), so it is not checked here.
  }
  if (missing.length) { if (debug) console.log(`🔍 ARCHIVE CHECK [${shipment.refNo}] — missing:`, missing); return false; }

  if (shipment.shipmentType === 'CHA Only') return true;

  // Full Freight shipment — everything required
  if (!ff.consigneeName) missing.push('Consignee Name');
  if (!ff.shipperName) missing.push('Shipper Name');
  if (!ff.grossWeight) missing.push('Gross Weight');
  if (!ff.weight) missing.push('Chargeable Weight');
  if (!ff.nominationDate) missing.push('Nomination Date');
  if (!ff.bookingDate) missing.push('Booking Date');
  if (!ff.pickupDate) missing.push('Pickup Date');
  if (!ff.etd) missing.push('ETD');
  if (!ff.eta) missing.push('ETA');
  if (!ff.mawb) missing.push('MAWB');
  if (!ff.hawb) missing.push('HAWB');
  if (!ff.awbDate) missing.push('AWB Date');
  if (!ff.preAlertsSentDate) missing.push('Pre-Alerts Sent Date');
  if (!cha.doCollectionDate) missing.push('DO Collection Date');
  if (missing.length) { if (debug) console.log(`🔍 ARCHIVE CHECK [${shipment.refNo}] — missing:`, missing); return false; }

  return true;
}

// ─── MARK INVOICE COMPLETE (FIXED) ───
// Checks ALL required fields for this shipment's type (see
// isArchiveEligible above). The moment everything required is present
// for the first time, this immediately archives the shipment (sets
// isArchived: true) and stamps `completedAt` on the Accounts record
// (once — never overwritten on later edits).
async function markInvoiceCompleteIfReady(id, req) {
  const shipment = await prisma.shipment.findUnique({
    where: { id },
    // ✅ FIXED — refNo and importExport were missing from this select, so the
  // check always treated every shipment as Import. Export shipments were
  // judged against BOE/OOC/Gate Pass fields they never have, so they could
  // never archive.
  select: { refNo: true, shipmentType: true, importExport: true, freightForwarding: true, cha: true, accounts: true }
  });
  if (!shipment || !shipment.accounts) return false;
  // Already stamped. If it was stamped a moment ago (by the save-time check in
  // recomputeCurrentStatus), report it as just-completed so the message still
  // says "moved to Archive".
  if (shipment.accounts.completedAt) return (Date.now() - new Date(shipment.accounts.completedAt).getTime()) < 5000;

  if (isArchiveEligible(shipment, true)) {
    await prisma.shipment.update({
      where: { id },
      data: {
        isArchived: true, // ✅ CHANGED — archives immediately now, instead of waiting 30 days
        accounts: { update: { completedAt: new Date() } },
        statusHistory: {
          create: {
            status: 'INVOICE_COMPLETE',
            remarks: 'All required fields complete — moved to Archive',
            changedBy: actorName(req)
          }
        }
      }
    });
    // ✅ NEW — Email 3 of 3: Invoice Ready. This block only ever runs
    // once per shipment (guarded by the completedAt check above), so
    // there's no risk of sending this twice. No CC.
    const full = await prisma.shipment.findUnique({
      where: { id },
      include: { freightForwarding: true, cha: true, accounts: true }
    });
    if (full?.freightForwarding?.autoEmailEnabled && full.freightForwarding.notificationEmail) {
      await sendInvoiceReadyOnce(full, req && req.user);
    }
    return true;
  }
  return false;
}

// ─── UPDATE INVOICE ───
const updateInvoice = async (req, res) => {
  try {
    const { id } = req.params;
    await ensureAccounts(id);
    const data = {};
    const parts = [];
    if (req.body.invoiceNumber !== undefined) { 
      data.invoiceNumber = req.body.invoiceNumber; 
      parts.push(`Invoice No: ${req.body.invoiceNumber}`); 
    }
    if (req.body.invoiceDate !== undefined) { 
      data.invoiceDate = req.body.invoiceDate ? new Date(req.body.invoiceDate) : null; 
      if (req.body.invoiceDate) parts.push(`Invoice Date: ${req.body.invoiceDate}`); 
    }
    
    if (Object.keys(data).length > 0) {
      await prisma.shipment.update({ 
        where: { id }, 
        data: { 
          accounts: { update: data }, 
          statusHistory: { 
            create: { 
              status: 'INVOICE_GENERATED', 
              remarks: parts.join(' | '),
              changedBy: actorName(req)
            } 
          } 
        } 
      });
      await stampAccountsHandler(id, req);
      await recomputeCurrentStatus(id); // ✅ NEW — moves status forward or back based on what's actually filled in
    }

    const justCompleted = await markInvoiceCompleteIfReady(id, req);

    const s = await getFullShipment(id);
    res.json({ 
      status: 'success', 
      data: s,
      message: justCompleted ? 'Invoice updated — complete, moved to Archive' : 'Invoice updated'
    });
  } catch (e) { 
    console.error(e); 
    res.status(500).json({ status: 'error', message: 'Failed to update invoice' }); 
  }
};

// ─── UPDATE INVOICE SENDING ───
const updateInvoiceSending = async (req, res) => {
  try {
    const { id } = req.params;
    await ensureAccounts(id);
    
    let justCompleted = false;
    
    if (req.body.sendingDate !== undefined) {
      const sendingDate = req.body.sendingDate ? new Date(req.body.sendingDate) : null;
      
      await prisma.shipment.update({ 
        where: { id }, 
        data: { 
          accounts: { update: { sendingDate: sendingDate } }, 
          statusHistory: { 
            create: { 
              status: 'INVOICE_SENT', 
              remarks: sendingDate ? `Invoice Sent Date: ${req.body.sendingDate}` : 'Invoice sent date cleared',
              changedBy: actorName(req)
            } 
          } 
        } 
      });
      await stampAccountsHandler(id, req);
      await recomputeCurrentStatus(id); // ✅ NEW
      
      justCompleted = await markInvoiceCompleteIfReady(id, req);
    }
    
    const s = await getFullShipment(id);
    res.json({ 
      status: 'success', 
      data: s,
      message: justCompleted ? 'Invoice sent — complete, moved to Archive' : 'Invoice sent'
    });
  } catch (e) { 
    console.error(e); 
    res.status(500).json({ status: 'error', message: 'Failed to update invoice sending' }); 
  }
};

// ─── GET ALL INVOICES ───
const getAllInvoices = async (req, res) => {
  try {
    const { search, page = 1, limit = 20 } = req.query;
    const where = {};
    if (search) where.OR = [{ invoiceNumber: { contains: search } }, { shipment: { refNo: { contains: search } } }];
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [invoices, total] = await Promise.all([
      prisma.accounts.findMany({ 
        where, 
        include: { shipment: { select: { id: true, refNo: true, currentStatus: true, isArchived: true } } }, 
        orderBy: { createdAt: 'desc' }, 
        skip, 
        take: parseInt(limit) 
      }),
      prisma.accounts.count({ where })
    ]);
    res.json({ 
      status: 'success', 
      data: invoices, 
      pagination: { 
        total, 
        page: parseInt(page), 
        limit: parseInt(limit), 
        totalPages: Math.ceil(total / parseInt(limit)) 
      } 
    });
  } catch (e) { 
    console.error(e); 
    res.status(500).json({ status: 'error', message: 'Failed to fetch invoices' }); 
  }
};

// The two invoice handlers are wrapped so each change is recorded in the change log (who, which field, old and new value).
module.exports = { updateInvoice: tracked(updateInvoice), updateInvoiceSending: tracked(updateInvoiceSending), getAllInvoices };