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
  const apply = process.argv[2] === 'apply'
  const rows = await prisma.shipment.findMany({
    where: { isArchived: true, isDeleted: false },
    include: { freightForwarding: true, cha: true, accounts: true },
  })

  const todo = []
  for (const sh of rows) {
    const miss = missingFields(sh)
    if (miss.length) todo.push({ sh, miss })
  }

  console.log(`\nArchive: ${rows.length} shipments, ${todo.length} have required fields empty.\n`)
  for (const { sh, miss } of todo) {
    const shown = miss.slice(0, 4).join(', ') + (miss.length > 4 ? ` +${miss.length - 4} more` : '')
    console.log(`${String(sh.refNo || sh.id).padEnd(16)} ${(sh.shipmentType || '-').padEnd(12)} missing: ${shown}`)
  }

  if (!apply) {
    console.log('\nNothing was changed. To move these back to Active, run:  node archiveFix.js apply\n')
    return
  }

  for (const { sh } of todo) {
    await prisma.shipment.update({
      where: { id: sh.id },
      data: {
        isArchived: false,
        ...(sh.accounts ? { accounts: { update: { completedAt: null } } } : {}),
        statusHistory: { create: { status: 'RESTORED', remarks: 'Moved back to Active - required details were still empty' } },
      },
    })
  }
  console.log(`\nDone. ${todo.length} shipments moved back to Active. They will archive again once every required field is filled.\n`)
}

main().catch((e) => console.error('Failed:', e.message)).finally(() => prisma.$disconnect())
