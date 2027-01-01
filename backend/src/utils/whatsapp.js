// backend/src/utils/whatsapp.js
// Turns a shipment stage change into a WhatsApp message waiting in the queue (WhatsappMessage).
// The message is sent through Meta's WhatsApp Cloud API using the approved template
// "pas_shipment_update" (see services/whatsappCloud.service.js). This file only prepares it:
// it works out the nine values the template needs and keeps them with the queued row.
//
// A message is only queued when the shipment has "WhatsApp updates" switched on AND a number saved.
// Each stage is queued once per shipment, ever (unique shipmentId + event).
//
// WHATSAPP_MODE decides what happens (set in Render):
//   off       nothing is queued, nothing is sent
//   test      nothing is queued from shipments; only the "Send test message" box works
//   approval  messages wait on the WhatsApp page until a person approves them
//   live      messages are approved automatically and sent within sending hours
const prisma = require('./prisma');

const TEMPLATE_NAME = process.env.WHATSAPP_TEMPLATE_NAME || 'pas_shipment_update';

function getMode() {
  const m = String(process.env.WHATSAPP_MODE || 'off').trim().toLowerCase();
  return ['off', 'test', 'approval', 'live'].includes(m) ? m : 'off';
}

// Order matters: if several stages appear at once (a sheet import, say) only the newest is sent.
// `at` is the date that stage happened, `milestone` is how it reads to the customer, `team` is the team
// whose phone and email are shown at the bottom, and `meaning` is the plain-English line for the customer.
// Stage order the Stage dropdown uses; "Quoted" and anything after it means the quotation has gone out.
const STAGES = ['Enquiry', 'Rates Requested', 'Quoted', 'Nomination', 'Draft', 'Pre-alerts', 'Checklist', 'BOE', 'OOC', 'POD', 'Invoice'];
const quotedOrLater = (s) => STAGES.indexOf(s.stage) >= STAGES.indexOf('Quoted');

const EVENTS = [
  { key: 'ENQUIRY_RECEIVED', team: 'FF',       milestone: 'Enquiry received',                   meaning: 'We have received your enquiry and our team is working on your rates.',
    at: (s) => s.ff.enquiryDate,                 isSet: () => true },
  { key: 'QUOTATION_SHARED', team: 'FF',       milestone: 'Quotation shared',                   meaning: 'Your quotation has been shared with you. Please confirm to proceed with the shipment.',
    at: () => null,                              isSet: (s) => quotedOrLater(s) },
  { key: 'NOMINATED',       team: 'FF',       milestone: 'Nomination confirmed',               meaning: 'We have received your nomination and will arrange the booking.',
    at: (s) => s.ff.nominationDate,              isSet: (s) => !!s.ff.nominationDate },
  { key: 'BOOKED',          team: 'FF',       milestone: 'Booking confirmed',                  meaning: 'Your booking is confirmed. We will arrange the cargo pickup.',
    at: (s) => s.ff.bookingDate,                 isSet: (s) => !!s.ff.bookingDate },
  { key: 'PICKED_UP',       team: 'FF',       milestone: 'Cargo picked up',                    meaning: 'Your cargo has been collected from the shipper and is on its way.',
    at: (s) => s.ff.pickupDate,                  isSet: (s) => !!s.ff.pickupDate },
  { key: 'SCHEDULED',       team: 'FF',       milestone: 'Shipment schedule confirmed',        meaning: 'Your shipment schedule is confirmed. The departure and arrival dates are in the details above.',
    at: () => null,                              isSet: (s) => !!(s.ff.etd || s.ff.eta) },
  { key: 'PRE_ALERTS',      team: 'FF',       milestone: 'Pre-alert sent',                     meaning: 'Your cargo documents have reached us. Customs filing is the next step.',
    at: (s) => s.ff.preAlertsSentDate,           isSet: (s) => !!s.ff.preAlertsSentDate },
  { key: 'BOE_FILED',       team: 'CHA',      milestone: 'Bill of Entry filed with customs',   meaning: 'Your Bill of Entry is filed with customs. We are now waiting for customs clearance.',
    at: (s) => s.cha.boeDate,                    isSet: (s) => s.isImport && !!s.cha.boeNo },
  { key: 'DO_COLLECTED',    team: 'CHA',      milestone: 'Delivery Order collected',           meaning: 'We have collected the Delivery Order (DO) for your cargo.',
    at: (s) => s.cha.doCollectionDate,           isSet: (s) => s.isImport && !!s.cha.doCollectionDate },
  { key: 'SB_FILED',        team: 'CHA',      milestone: 'Shipping Bill filed with customs',   meaning: 'Your Shipping Bill is filed with customs. We are now waiting for the Let Export Order.',
    at: (s) => s.cha.sbDate,                     isSet: (s) => !s.isImport && !!s.cha.sbNo },
  { key: 'CUSTOMS_CLEARED', team: 'CHA',      milestone: 'Customs clearance completed (OOC)',  meaning: 'Customs clearance is complete. We will arrange delivery.',
    at: (s) => s.cha.oocDate,                    isSet: (s) => s.isImport && !!s.cha.oocDate },
  { key: 'GATE_PASS',       team: 'CHA',      milestone: 'Gate pass issued',                   meaning: 'The gate pass is issued and your cargo is ready to leave the terminal for delivery.',
    at: (s) => s.cha.gatePassDate,               isSet: (s) => s.isImport && !!s.cha.gatePassDate },
  { key: 'LEO_DONE',        team: 'CHA',      milestone: 'Let Export Order received',          meaning: 'Customs has cleared your export cargo. We will now hand it over for shipping.',
    at: (s) => s.cha.leoDate,                    isSet: (s) => !s.isImport && !!s.cha.leoDate },
  { key: 'HANDED_OVER',     team: 'CHA',      milestone: 'Handed over for export',             meaning: 'Your cargo has been handed over for export and is on its way.',
    at: (s) => s.cha.handOverDate,               isSet: (s) => !s.isImport && !!s.cha.handOverDate },
  { key: 'DELIVERED',       team: 'FF',       milestone: 'Delivered',                          meaning: 'Your cargo has been delivered successfully.',
    at: (s) => s.cha.deliveryDate || s.ff.deliveryDate, isSet: (s) => !!(s.cha.deliveryDate || s.ff.deliveryDate) },
  { key: 'INVOICE_SENT',    team: 'ACCOUNTS', milestone: 'Invoice sent by email',              meaning: 'Your invoice has been sent to your email. Please check it and contact us if you have any questions.',
    at: (s) => s.accounts.sendingDate,           isSet: (s) => !!s.accounts.sendingDate },
];

// Shown when a team has no phone or email saved on the WhatsApp page yet.
const DEFAULT_CONTACTS = {
  FF:       { label: 'Freight Forwarding team', phone: '90361 01201', email: 'ff@pasfreight.com' },
  CHA:      { label: 'Customs (CHA) team',      phone: '90361 01201', email: 'cha@pasfreight.com' },
  ACCOUNTS: { label: 'Accounts team',           phone: '90361 01201', email: 'support@pasfreight.com' },
};
const TEAMS = Object.keys(DEFAULT_CONTACTS);

// Saved contacts, with the defaults filling any gap.
async function getTeamContacts() {
  let rows = [];
  try { rows = await prisma.whatsappTeamContact.findMany(); } catch (err) { console.error('team contacts load failed:', err.message); }
  const out = {};
  for (const team of TEAMS) {
    const row = rows.find((r) => r.team === team) || {};
    out[team] = {
      label: DEFAULT_CONTACTS[team].label,
      phone: (row.phone || '').trim() || DEFAULT_CONTACTS[team].phone,
      email: (row.email || '').trim() || DEFAULT_CONTACTS[team].email,
    };
  }
  return out;
}

// 98450 12345, +91 98450 12345, 09845012345 -> 919845012345. Returns null if it is not a real number.
function normalizeNumber(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = '91' + digits;
  if (digits.length < 11 || digits.length > 15) return null;
  return digits;
}

const dmy = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata' }).replace(/\//g, '-');
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : String(+Number(v).toFixed(2)));

// WhatsApp does not accept new lines, tabs or long runs of spaces inside a template value, and an empty value
// makes the whole message fail, so every value is tidied and has a fallback.
const clean = (v, fallback, max = 200) => {
  const t = String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return t || fallback;
};

const MODE_TEXT = { Air: 'by Air', 'Sea FCL': 'by Sea (FCL)', 'Sea LCL': 'by Sea (LCL)', Courier: 'by Courier' };

// The nine values for the approved template, in order:
// 1 customer, 2 route and mode, 3 reference, 4 AWB / BL, 5 milestone, 6 date, 7 details, 8 what it means, 9 team contact
function buildVars(event, ctx) {
  const ev = EVENTS.find((e) => e.key === event);
  if (!ev) return null;
  const team = ctx.contacts && ctx.contacts[ev.team] ? ctx.contacts[ev.team] : { ...DEFAULT_CONTACTS[ev.team] };

  const route = ctx.from && ctx.to ? `${clean(ctx.from, '', 40)} to ${clean(ctx.to, '', 40)}` : '';
  const how = MODE_TEXT[ctx.mode] || '';
  const trip = clean([route, how].filter(Boolean).join(' '), ctx.isImport === false ? 'Export' : 'Import', 90);

  const details = [];
  if (num(ctx.packages)) details.push(`${num(ctx.packages)} pkts`);
  if (num(ctx.weight)) details.push(`${num(ctx.weight)} kg`);
  if (ctx.location) details.push(clean(ctx.location, '', 40));
  if (ctx.etd) details.push(`ETD ${dmy(ctx.etd)}`);
  if (ctx.eta) details.push(`ETA ${dmy(ctx.eta)}`);

  const contact = [team.phone, team.email].filter(Boolean).join(' / ');

  return [
    clean(ctx.name, 'Sir/Madam', 60),
    trip,
    clean(ctx.refNo, '-', 40),
    clean(ctx.awb, 'Not yet available', 40),
    ev.milestone,
    dmy(ctx.at || new Date()),
    clean(details.join(', '), 'Details will follow', 120),
    ev.meaning,
    clean(`${team.label}: ${contact}`, team.label, 160),
  ];
}

// The full text a customer sees: the same words as the approved template with the values filled in.
// This is what the approval page shows. (What is actually sent is the template plus the values.)
function renderBody(v) {
  return [
    '*SHIPMENT STATUS UPDATE*',
    '',
    `Dear ${v[0]},`,
    '',
    `This is a status update for your *${v[1]}* shipment.`,
    '',
    `*Reference:* ${v[2]}`,
    `*AWB / BL No:* ${v[3]}`,
    `*Latest Milestone:* ${v[4]}`,
    `*Date:* ${v[5]}`,
    `*Details:* ${v[6]}`,
    '',
    `*What this means:* ${v[7]}`,
    '',
    `*Need help?* Contact our ${v[8]}`,
    '',
    'Thank you for choosing PAS Freight Services.',
    '',
    'PAS Freight Services Pvt Ltd | WCA ID 115513',
  ].join('\n');
}

// `s` is the shipment as already loaded by the caller (refNo, importExport, freightForwarding, cha, accounts).
async function queueWhatsappForShipment(shipmentId, s) {
  try {
    const mode = getMode();
    if (mode !== 'approval' && mode !== 'live') return; // off and test never queue customer messages

    const ff = s.freightForwarding || {};
    if (!ff.autoWhatsappEnabled) return;
    const number = normalizeNumber(ff.whatsappNumber);
    if (!number) return;

    const view = { ff, cha: s.cha || {}, accounts: s.accounts || {}, isImport: s.importExport !== 'Export', stage: s.shipmentStage };
    const reached = EVENTS.filter((e) => e.isSet(view)).map((e) => e.key);
    if (!reached.length) return;

    const done = await prisma.whatsappMessage.findMany({ where: { shipmentId }, select: { event: true } });
    const doneSet = new Set(done.map((r) => r.event));
    const fresh = reached.filter((k) => !doneSet.has(k));
    if (!fresh.length) return;

    // A stage that happened more than a few days ago is never sent (a late import must not tell a customer
    // about last month). A few stages have no date of their own (quotation shared, schedule confirmed): those
    // count as current only while they are the newest stage reached, so an old shipment that has long moved
    // on never sends "your quotation has been shared".
    const maxAgeMs = (parseInt(process.env.WHATSAPP_MAX_AGE_DAYS, 10) || 3) * 86400000;
    const newestReached = reached[reached.length - 1];
    const isRecent = (key) => {
      const at = EVENTS.find((e) => e.key === key).at(view);
      if (!at) return key === newestReached;
      return Date.now() - new Date(at).getTime() <= maxAgeMs;
    };
    const eligible = fresh.filter(isRecent);

    const optedOut = await prisma.whatsappOptOut.findUnique({ where: { number } });
    const latest = eligible[eligible.length - 1];
    const name = ff.customerName || (view.isImport ? ff.consigneeName : ff.shipperName) || '';
    const autoApprove = mode === 'live';
    const contacts = await getTeamContacts();

    for (const event of fresh) {
      const send = event === latest && !optedOut;
      const vars = send ? buildVars(event, {
        refNo: s.refNo, name, mode: s.shipmentType, isImport: view.isImport, contacts,
        from: ff.fromLocation, to: ff.toLocation, awb: ff.mawb || ff.hawb,
        packages: ff.noOfPackages, weight: ff.weight || ff.grossWeight,
        at: EVENTS.find((e) => e.key === event).at(view), location: ff.portLocation, etd: ff.etd, eta: ff.eta,
      }) : null;
      const row = {
        shipmentId, refNo: s.refNo, event, toNumber: number, customerName: name || null,
        body: vars ? renderBody(vars) : '',
        vars: vars || undefined,
        senderSlot: 1,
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

module.exports = {
  EVENTS, TEAMS, DEFAULT_CONTACTS, TEMPLATE_NAME,
  getMode, getTeamContacts, normalizeNumber, buildVars, renderBody, queueWhatsappForShipment,
};
