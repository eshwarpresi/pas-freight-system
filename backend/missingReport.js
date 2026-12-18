require('dotenv').config()
const fs = require('fs')
const { PrismaClient } = require('@prisma/client')

const prisma = new PrismaClient()

const blank = (v) => v === null || v === undefined || v === ''
const DAY = 86400000

function missingFor(sh) {
  const ff = sh.freightForwarding || {}
  const cha = sh.cha || {}
  const acc = sh.accounts || {}
  const simple = ['Transport', 'DO Release', 'FF Only'].includes(sh.shipmentType)
  const chaOnly = sh.shipmentType === 'CHA Only'
  const isExport = sh.importExport === 'Export'
  const out = []
  const check = (team, pairs) => pairs.forEach(([label, v]) => { if (blank(v)) out.push({ team, label }) })

  if (!simple && !chaOnly) {
    check('Freight', [
      ['Consignee Name', ff.consigneeName], ['Shipper Name', ff.shipperName],
      ['Gross Weight', ff.grossWeight], ['Chargeable Weight', ff.weight],
      ['Nomination Date', ff.nominationDate], ['Booking Date', ff.bookingDate], ['Pickup Date', ff.pickupDate],
      ['ETD', ff.etd], ['ETA', ff.eta],
      ['MAWB', ff.mawb], ['HAWB', ff.hawb], ['AWB Date', ff.awbDate],
      ['Pre-Alerts Sent On', ff.preAlertsSentDate], ['DO Collection Date', cha.doCollectionDate],
    ])
  }
  if (!simple) {
    check('Customs', [
      ['Job No', cha.jobNo], ['Checklist Date', cha.checklistDate], ['Approval Date', cha.checklistApprovalDate],
      ...(isExport
        ? [['SB No', cha.sbNo], ['SB Date', cha.sbDate], ['LEO Date', cha.leoDate], ['Hand Over Date', cha.handOverDate]]
        : [['BOE No', cha.boeNo], ['BOE Date', cha.boeDate], ['OOC Date', cha.oocDate], ['Gate Pass Date', cha.gatePassDate], ['Delivery Date', cha.deliveryDate]]),
      ['Tracking No', cha.trackingNumber],
    ])
  }
  check('Accounts', [['Invoice No', acc.invoiceNumber], ['Invoice Date', acc.invoiceDate], ['Sending Date', acc.sendingDate]])
  return out
}

const csv = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'
const pad = (n, w = 6) => String(n).padStart(w)
const bump = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by)
const top = (map) => [...map.entries()].sort((a, b) => b[1] - a[1])

async function main() {
  if (!prisma.shipment) {
    console.log('No "shipment" model found. Models:', Object.keys(prisma).filter((k) => !k.startsWith('_') && !k.startsWith('$')).join(', '))
    return
  }
  const rows = await prisma.shipment.findMany({
    where: { isArchived: false, NOT: { currentStatus: 'CANCELLED' } },
    include: { freightForwarding: true, cha: true, accounts: true },
  })
  const now = Date.now()

  const byTeam = { Freight: new Map(), Customs: new Map(), Accounts: new Map() }
  const shipmentsNeeding = { Freight: 0, Customs: 0, Accounts: 0 }
  const missingCount = new Map()
  const invoiced = []
  const enquiryAge = new Map()
  const lines = ['Ref No,Type,Import/Export,Status,Created,Freight missing,Customs missing,Accounts missing,Total missing']

  for (const sh of rows) {
    const miss = missingFor(sh)
    const teams = { Freight: [], Customs: [], Accounts: [] }
    miss.forEach((m) => { teams[m.team].push(m.label); bump(byTeam[m.team], m.label) })
    for (const t of Object.keys(teams)) if (teams[t].length) shipmentsNeeding[t]++
    bump(missingCount, miss.length >= 10 ? '10 or more' : String(miss.length))

    if (['INVOICE_SENT', 'INVOICE_GENERATED'].includes(sh.currentStatus)) invoiced.push({ sh, miss })
    if (sh.currentStatus === 'ENQUIRY') {
      const days = Math.floor((now - new Date(sh.createdAt).getTime()) / DAY)
      bump(enquiryAge, days <= 5 ? '0-5 days' : days <= 15 ? '6-15 days' : days <= 30 ? '16-30 days' : 'over 30 days')
    }
    lines.push([
      sh.refNo, sh.shipmentType, sh.importExport, sh.currentStatus,
      sh.createdAt ? new Date(sh.createdAt).toISOString().slice(0, 10) : '',
      teams.Freight.join('; '), teams.Customs.join('; '), teams.Accounts.join('; '), miss.length,
    ].map(csv).join(','))
  }

  console.log(`\nOpen shipments checked: ${rows.length}`)
  console.log('\nShipments that still need something from each team')
  console.log('--------------------------------------------------')
  for (const t of Object.keys(shipmentsNeeding)) console.log(pad(shipmentsNeeding[t]), ' ', t)

  for (const t of Object.keys(byTeam)) {
    console.log(`\n${t}: fields still empty (shipments)`)
    console.log('-'.repeat(40))
    for (const [label, n] of top(byTeam[t])) console.log(pad(n), ' ', label)
  }

  console.log('\nHow many fields are missing per shipment')
  console.log('----------------------------------------')
  for (const k of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10 or more']) if (missingCount.has(k)) console.log(pad(missingCount.get(k)), ' ', k + (k === '1' ? ' field' : k === '0' ? ' (complete but not archived)' : ' fields'))

  const invMissing = invoiced.filter((x) => x.miss.length)
  console.log(`\nInvoiced shipments: ${invoiced.length}, of which ${invMissing.length} still have empty fields`)
  const invTeams = { Freight: 0, Customs: 0, Accounts: 0 }
  invMissing.forEach((x) => { const seen = new Set(x.miss.map((m) => m.team)); seen.forEach((t) => invTeams[t]++) })
  for (const t of Object.keys(invTeams)) console.log(pad(invTeams[t]), ' need', t)

  console.log('\nEnquiries by age (created)')
  console.log('--------------------------')
  for (const k of ['0-5 days', '6-15 days', '16-30 days', 'over 30 days']) if (enquiryAge.has(k)) console.log(pad(enquiryAge.get(k)), ' ', k)

  fs.writeFileSync('open-shipments-missing.csv', lines.join('\r\n'), 'utf8')
  console.log('\nFull list saved to open-shipments-missing.csv in this folder (open it in Excel).\n')
}

main()
  .catch((e) => console.error('Failed:', e.message))
  .finally(() => prisma.$disconnect())
