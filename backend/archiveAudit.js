require('dotenv').config()
const { PrismaClient } = require('@prisma/client')
const prisma = new PrismaClient()

const SIMPLE = ['Transport', 'DO Release', 'FF Only']

function missingFields(sh) {
  const ff = sh.freightForwarding || {}
  const cha = sh.cha || {}
  const acc = sh.accounts || {}
  const miss = []
  const need = (ok, name) => { if (!ok) miss.push(name) }

  need(acc.invoiceNumber, 'Invoice No')
  need(acc.invoiceDate, 'Invoice Date')
  need(acc.sendingDate, 'Invoice Sending Date')
  if (SIMPLE.includes(sh.shipmentType)) return miss

  const isExport = sh.importExport === 'Export'
  need(cha.jobNo, 'Job No')
  need(cha.checklistDate, 'Checklist Date')
  need(cha.checklistApprovalDate, 'Checklist Approval Date')
  if (isExport) {
    need(cha.sbNo, 'SB No')
    need(cha.sbDate, 'SB Date')
    need(cha.leoDate, 'LEO Date')
    need(cha.handOverDate, 'Hand Over Date')
  } else {
    need(cha.boeNo, 'BOE No')
    need(cha.boeDate, 'BOE Date')
    need(cha.oocDate, 'OOC Date')
    need(cha.gatePassDate, 'Gate Pass Date')
    need(cha.deliveryDate, 'Delivery Date')
  }
  if (sh.shipmentType === 'CHA Only') return miss

  need(ff.consigneeName, 'Consignee')
  need(ff.shipperName, 'Shipper')
  need(ff.grossWeight, 'Gross Weight')
  need(ff.weight, 'Weight')
  need(ff.nominationDate, 'Nomination Date')
  need(ff.bookingDate, 'Booking Date')
  need(ff.pickupDate, 'Pickup Date')
  need(ff.etd, 'ETD')
  need(ff.eta, 'ETA')
  need(ff.mawb, 'MAWB')
  need(ff.hawb, 'HAWB')
  need(ff.awbDate, 'AWB Date')
  need(ff.preAlertsSentDate, 'Pre-Alerts Sent Date')
  need(cha.doCollectionDate, 'DO Collection Date')
  return miss
}

async function main() {
  const rows = await prisma.shipment.findMany({
    where: { isArchived: true, isDeleted: false },
    include: { freightForwarding: true, cha: true, accounts: true },
  })

  const byType = new Map()
  const byField = new Map()
  let incomplete = 0

  for (const sh of rows) {
    const miss = missingFields(sh)
    if (miss.length === 0) continue
    incomplete++
    const k = `${sh.shipmentType || '(no type)'} / ${sh.importExport || 'Import'}`
    byType.set(k, (byType.get(k) || 0) + 1)
    for (const f of miss) byField.set(f, (byField.get(f) || 0) + 1)
  }

  console.log(`\nShipments in the Archive: ${rows.length}`)
  console.log(`  fully filled (correctly archived): ${rows.length - incomplete}`)
  console.log(`  still have required fields empty:  ${incomplete}`)

  console.log('\nThe incomplete ones, by type:')
  for (const [k, n] of [...byType.entries()].sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(6), ' ', k)

  console.log('\nMost common empty fields among them:')
  for (const [f, n] of [...byField.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(String(n).padStart(6), ' ', f)
  console.log('')
}

main().catch((e) => console.error('Failed:', e.message)).finally(() => prisma.$disconnect())
