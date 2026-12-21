// backend/src/utils/whatsapp.js
// Turns a shipment stage change into a WhatsApp message waiting in the queue (WhatsappMessage).
// Nothing is sent from here: a small sender program on the office PC picks approved messages up
// through /api/whatsapp/sender/* and reports back.
//
// A message is only queued when the shipment has "WhatsApp updates" switched on AND a number saved.
// Each stage is queued once per shipment, ever (unique shipmentId + event).
const prisma = require('./prisma');

// Order matters: if several stages appear at once (a sheet import, say) only the newest is sent.
// `at` is the date that stage happened, `milestone` is how it reads to the customer.
const EVENTS = [
  { key: 'NOMINATED',       milestone: 'Nomination confirmed',               at: (s) => s.ff.nominationDate,              isSet: (s) => !!s.ff.nominationDate },
  { key: 'BOOKED',          milestone: 'Booking confirmed',                  at: (s) => s.ff.bookingDate,                 isSet: (s) => !!s.ff.bookingDate },
  { key: 'PICKED_UP',       milestone: 'Cargo picked up',                    at: (s) => s.ff.pickupDate,                  isSet: (s) => !!s.ff.pickupDate },
  { key: 'PRE_ALERTS',      milestone: 'Pre-alert sent',                     at: (s) => s.ff.preAlertsSentDate,           isSet: (s) => !!s.ff.preAlertsSentDate },
  { key: 'BOE_FILED',       milestone: 'Bill of Entry filed with customs',   at: (s) => s.cha.boeDate,                    isSet: (s) => s.isImport && !!s.cha.boeNo },
  { key: 'SB_FILED',        milestone: 'Shipping Bill filed with customs',   at: (s) => s.cha.sbDate,                     isSet: (s) => !s.isImport && !!s.cha.sbNo },
  { key: 'CUSTOMS_CLEARED', milestone: 'Customs clearance completed (OOC)',  at: (s) => s.cha.oocDate,                    isSet: (s) => s.isImport && !!s.cha.oocDate },
  { key: 'LEO_DONE',        milestone: 'Let Export Order received',          at: (s) => s.cha.leoDate,                    isSet: (s) => !s.isImport && !!s.cha.leoDate },
  { key: 'HANDED_OVER',     milestone: 'Handed over for export',             at: (s) => s.cha.handOverDate,               isSet: (s) => !s.isImport && !!s.cha.handOverDate },
  { key: 'DELIVERED',       milestone: 'Delivered',                          at: (s) => s.cha.deliveryDate || s.ff.deliveryDate, isSet: (s) => !!(s.cha.deliveryDate || s.ff.deliveryDate) },
  { key: 'INVOICE_SENT',    milestone: 'Invoice sent by email',              at: (s) => s.accounts.sendingDate,           isSet: (s) => !!s.accounts.sendingDate },
];

// Three opening lines so the five numbers never send the same sentence all day. The rest of the layout is fixed.
const INTROS = [
  'This is a status update for your {route}shipment.',
  'Here is the latest update on your {route}shipment.',
  'We are writing with a status update on your {route}shipment.',
];

// 98450 12345, +91 98450 12345, 09845012345 -> 919845012345. Returns null if it is not a real number.
function normalizeNumber(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = '91' + digits;
  if (digits.length < 11 || digits.length > 15) return null;
  return digits;
}

function pick(list, seed) {
  let h = 0;
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

const dmy = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata' }).replace(/\//g, '-');
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : String(+Number(v).toFixed(2)));
const IDENTIFIER = { Air: 'AWB Number', 'Sea FCL': 'BL Number', 'Sea LCL': 'BL Number', Courier: 'Tracking Number' };

// Same layout as the airline-style status cards: a bold title, then one fact per line.
// A line is left out when the DSR has no value for it.
function buildMessage(event, ctx) {
  const ev = EVENTS.find((e) => e.key === event);
  if (!ev) return null;
  const route = ctx.from && ctx.to ? `*${ctx.from} - ${ctx.to}* ` : '';
  const intro = pick(INTROS, `${ctx.shipmentId}:${event}`).replace('{route}', route);
  const lines = [
    '*SHIPMENT STATUS UPDATE*',
    '',
    `Dear ${ctx.name || 'Sir/Madam'},`,
    '',
    intro,
    '',
    `*Reference* : ${ctx.refNo}`,
  ];
  const awb = ctx.awb;
  if (awb) lines.push(`*${IDENTIFIER[ctx.mode] || 'Document No'}* : ${awb}`);
  lines.push(`*Latest Milestone* : ${ev.milestone}`);
  if (num(ctx.packages)) lines.push(`*Packages* : ${num(ctx.packages)}`);
  if (num(ctx.weight)) lines.push(`*Weight* : ${num(ctx.weight)} Kgs`);
  if (ctx.at) lines.push(`*Date* : ${dmy(ctx.at)}`);
  if (ctx.location) lines.push(`*Location* : ${ctx.location}`);
  if (ctx.etd) lines.push(`*ETD* : ${dmy(ctx.etd)}`);
  if (ctx.eta) lines.push(`*ETA* : ${dmy(ctx.eta)}`);
  const trackUrl = String(process.env.WHATSAPP_TRACK_URL || '').trim();
  if (trackUrl) lines.push('', `Track your shipment: ${trackUrl.replace('{ref}', encodeURIComponent(ctx.refNo))}`);
  lines.push('', 'Regards,', '*PAS Freight*');
  return lines.join('\n');
}

const SLOTS = Math.max(1, parseInt(process.env.WHATSAPP_SENDER_SLOTS, 10) || 5);

// The same customer always goes through the same SIM.
function slotFor(number) {
  return (parseInt(number.slice(-4), 10) % SLOTS) + 1;
}

// `s` is the shipment as already loaded by the caller (refNo, importExport, freightForwarding, cha, accounts).
async function queueWhatsappForShipment(shipmentId, s) {
  try {
    const ff = s.freightForwarding || {};
    if (!ff.autoWhatsappEnabled) return;
    const number = normalizeNumber(ff.whatsappNumber);
    if (!number) return;

    const view = { ff, cha: s.cha || {}, accounts: s.accounts || {}, isImport: s.importExport !== 'Export' };
    const reached = EVENTS.filter((e) => e.isSet(view)).map((e) => e.key);
    if (!reached.length) return;

    const done = await prisma.whatsappMessage.findMany({ where: { shipmentId }, select: { event: true } });
    const doneSet = new Set(done.map((r) => r.event));
    const fresh = reached.filter((k) => !doneSet.has(k));
    if (!fresh.length) return;

    // A stage that happened more than a few days ago is never sent (a late import must not tell a customer
    // about last month). A stage with no date saved is treated as current.
    const maxAgeMs = (parseInt(process.env.WHATSAPP_MAX_AGE_DAYS, 10) || 3) * 86400000;
    const isRecent = (key) => {
      const at = EVENTS.find((e) => e.key === key).at(view);
      return !at || Date.now() - new Date(at).getTime() <= maxAgeMs;
    };
    const eligible = fresh.filter(isRecent);

    const optedOut = await prisma.whatsappOptOut.findUnique({ where: { number } });
    const latest = eligible[eligible.length - 1];
    const name = ff.customerName || (view.isImport ? ff.consigneeName : ff.shipperName) || '';
    const autoApprove = String(process.env.WHATSAPP_AUTO_APPROVE || '').toLowerCase() === 'true';

    for (const event of fresh) {
      const send = event === latest && !optedOut;
      const row = {
        shipmentId, refNo: s.refNo, event, toNumber: number, customerName: name || null,
        body: send ? buildMessage(event, {
          shipmentId, refNo: s.refNo, name, mode: s.shipmentType,
          from: ff.fromLocation, to: ff.toLocation, awb: ff.mawb || ff.hawb,
          packages: ff.noOfPackages, weight: ff.weight || ff.grossWeight,
          at: EVENTS.find((e) => e.key === event).at(view), location: ff.portLocation,
          etd: ff.etd, eta: ff.eta,
        }) : '',
        senderSlot: slotFor(number),
        status: send ? (autoApprove ? 'APPROVED' : 'PENDING_APPROVAL') : 'SKIPPED',
        error: send ? null : (!eligible.includes(event) ? 'Not sent: this stage is too old' : optedOut && event === latest ? 'Customer opted out' : 'Not sent: a newer update replaced it'),
        approvedAt: send && autoApprove ? new Date() : null,
        approvedBy: send && autoApprove ? 'auto' : null,
      };
      try {
        await prisma.whatsappMessage.create({ data: row });
      } catch (err) {
        if (err.code !== 'P2002') throw err; // two saves at once: the other one already queued it
      }
    }
  } catch (err) {
    console.error('queueWhatsappForShipment failed:', err.message);
  }
}

module.exports = { EVENTS, INTROS, normalizeNumber, buildMessage, slotFor, queueWhatsappForShipment };