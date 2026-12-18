require('dotenv').config()
const { PrismaClient } = require('@prisma/client')
const prisma = new PrismaClient()

const blank = (v) => v === null || v === undefined || v === ''
const SIMPLE = ['Transport', 'DO Release', 'FF Only']
const pad = (n, w = 6) => String(n).padStart(w)

function requiredFor(sh) {
  const ff = sh.freightForwarding || {}
  const cha = sh.cha || {}
  const acc = sh.accounts || {}
  const type = sh.shipmentType
  const simple = SIMPLE.includes(type)
  const chaOnly = type === 'CHA Only'
  const isExport = sh.importExport === 'Export'
  const chaExportScreen = chaOnly && isExport
  const out = []
  const add = (team, label, value, shown = true) => out.push({ team, label, empty: blank(value), shown })

  if (!simple && !chaOnly) {
    add('Freight', 'Consignee Name', ff.consigneeName); add('Freight', 'Shipper Name', ff.shipperName)
    add('Freight', 'Gross Weight', ff.grossWeight); add('Freight', 'Chargeable Weight', ff.weight)
    add('Freight', 'Nomination Date', ff.nominationDate); add('Freight', 'Booking Date', ff.bookingDate)
    add('Freight', 'Pickup Date', ff.pickupDate); add('Freight', 'ETD', ff.etd); add('Freight', 'ETA', ff.eta)
    add('Freight', 'MAWB', ff.mawb); add('Freight', 'HAWB', ff.hawb); add('Freight', 'AWB Date', ff.awbDate)
    add('Freight', 'Pre-Alerts Sent On', ff.preAlertsSentDate); add('Freight', 'DO Collection Date', cha.doCollectionDate)
  }
  if (!simple) {
    add('Customs', 'Job No', cha.jobNo); add('Customs', 'Checklist Date', cha.checklistDate); add('Customs', 'Approval Date', cha.checklistApprovalDate)
    if (isExport) {
      add('Customs', 'SB No', cha.sbNo, chaExportScreen); add('Customs', 'SB Date', cha.sbDate, chaExportScreen)
      add('Customs', 'LEO Date', cha.leoDate, chaExportScreen); add('Customs', 'Hand Over Date', cha.handOverDate, chaExportScreen)
      add('Customs', 'Tracking No', cha.trackingNumber, false)
    } else {
      add('Customs', 'BOE No', cha.boeNo); add('Customs', 'BOE Date', cha.boeDate); add('Customs', 'OOC Date', cha.oocDate)
      add('Customs', 'Gate Pass Date', cha.gatePassDate); add('Customs', 'Delivery Date', cha.deliveryDate)
      add('Customs', 'Tracking No', cha.trackingNumber)
    }
  }
  add('Accounts', 'Invoice No', acc.invoiceNumber); add('Accounts', 'Invoice Date', acc.invoiceDate); add('Accounts', 'Sending Date', acc.sendingDate)
  return out
}

async function main() {
  if (!prisma.shipment) { console.log('No shipment model found'); return }
  const rows = await prisma.shipment.findMany({
    where: { isArchived: false, isDeleted: false, NOT: { currentStatus: 'CANCELLED' } },
    include: { freightForwarding: true, cha: true, accounts: true },
  })

  const groups = new Map()
  const stuck = new Map()
  const stuckBy = new Map()
  const scenarios = [
    ['Tracking No optional', ['Tracking No']],
    ['Tracking No + Pickup Date optional', ['Tracking No', 'Pickup Date']],
    ['Tracking No + Pickup Date + Pre-Alerts optional', ['Tracking No', 'Pickup Date', 'Pre-Alerts Sent On']],
    ['... + DO Collection Date optional', ['Tracking No', 'Pickup Date', 'Pre-Alerts Sent On', 'DO Collection Date']],
  ]
  const wouldClose = scenarios.map(() => 0)
  const invoicedClose = scenarios.map(() => 0)
  let invoicedOpen = 0

  for (const sh of rows) {
    const key = `${sh.shipmentType || '(no type)'} / ${sh.importExport || 'Import (blank)'}`
    groups.set(key, (groups.get(key) || 0) + 1)
    const req = requiredFor(sh)
    const emptyAll = req.filter((r) => r.empty)
    const emptyShown = emptyAll.filter((r) => r.shown)
    const emptyHidden = emptyAll.filter((r) => !r.shown)
    if (emptyShown.length === 0 && emptyHidden.length > 0) {
      stuck.set(key, (stuck.get(key) || 0) + 1)
      emptyHidden.forEach((r) => stuckBy.set(`${key}  ->  ${r.label}`, (stuckBy.get(`${key}  ->  ${r.label}`) || 0) + 1))
    }
    const invoiced = ['INVOICE_SENT', 'INVOICE_GENERATED'].includes(sh.currentStatus)
    if (invoiced) invoicedOpen++
    scenarios.forEach(([, optional], i) => {
      const still = emptyAll.filter((r) => !optional.includes(r.label))
      if (still.length === 0) { wouldClose[i]++; if (invoiced) invoicedClose[i]++ }
    })
  }

  console.log(`\nOpen shipments: ${rows.length}\n`)
  console.log('By type (open)')
  console.log('--------------')
  for (const [k, n] of [...groups.entries()].sort((a, b) => b[1] - a[1])) console.log(pad(n), ' ', k)

  console.log('\nShipments that can NEVER complete: everything on their screen is filled, but a required field has no box')
  console.log('------------------------------------------------------------------------------------------------------')
  if (!stuck.size) console.log('  none')
  for (const [k, n] of [...stuck.entries()].sort((a, b) => b[1] - a[1])) console.log(pad(n), ' ', k)
  for (const [k, n] of [...stuckBy.entries()].sort((a, b) => b[1] - a[1])) console.log('        ', pad(n, 4), k)

  console.log(`\nWhat-if: shipments that would be COMPLETE (moves to Archive) if these fields became optional`)
  console.log(`(open invoiced shipments: ${invoicedOpen})`)
  console.log('------------------------------------------------------------------------------------------')
  scenarios.forEach(([name], i) => console.log(pad(wouldClose[i]), ' total,', pad(invoicedClose[i]), ' invoiced   ', name))
  console.log('')
}

main().catch((e) => console.error('Failed:', e.message)).finally(() => prisma.$disconnect())
