require('dotenv').config()
const { PrismaClient } = require('@prisma/client')
const prisma = new PrismaClient()

const SIMPLE = ['Transport', 'DO Release', 'FF Only']

function eligible(sh) {
  const ff = sh.freightForwarding || {}
  const cha = sh.cha || {}
  const acc = sh.accounts || {}
  if (!acc.invoiceNumber || !acc.invoiceDate || !acc.sendingDate) return false
  if (SIMPLE.includes(sh.shipmentType)) return true
  const isExport = sh.importExport === 'Export'
  if (!cha.jobNo || !cha.checklistDate || !cha.checklistApprovalDate) return false
  if (isExport) {
    if (!cha.sbNo || !cha.sbDate || !cha.leoDate || !cha.handOverDate) return false
  } else {
    if (!cha.boeNo || !cha.boeDate || !cha.oocDate || !cha.gatePassDate || !cha.deliveryDate) return false
  }
  if (sh.shipmentType === 'CHA Only') return true
  return !!(ff.consigneeName && ff.shipperName && ff.grossWeight && ff.weight && ff.nominationDate && ff.bookingDate &&
    ff.pickupDate && ff.etd && ff.eta && ff.mawb && ff.hawb && ff.awbDate && ff.preAlertsSentDate && cha.doCollectionDate)
}

async function main() {
  const rows = await prisma.shipment.findMany({
    where: { isArchived: false, isDeleted: false, NOT: { currentStatus: 'CANCELLED' }, accounts: { completedAt: null } },
    include: { freightForwarding: true, cha: true, accounts: true, statusHistory: { where: { status: 'EMAIL_INVOICE_READY' }, select: { id: true } } },
  })
  const ready = rows.filter(eligible)
  const byType = new Map()
  let wouldEmail = 0
  for (const sh of ready) {
    const k = `${sh.shipmentType || '(no type)'} / ${sh.importExport || 'Import'}`
    byType.set(k, (byType.get(k) || 0) + 1)
    const ff = sh.freightForwarding || {}
    if (ff.autoEmailEnabled && ff.notificationEmail && sh.statusHistory.length === 0) wouldEmail++
  }
  console.log(`\nOpen shipments checked: ${rows.length}`)
  console.log(`Will move to the Archive by themselves after the update: ${ready.length}`)
  for (const [k, n] of [...byType.entries()].sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(6), ' ', k)
  console.log(`\nOf these, "Invoice Ready" customer emails that would be sent: ${wouldEmail}`)
  console.log(wouldEmail === 0 ? '  -> none, safe to deploy.\n' : '  -> these customers would get an email now. Tell me before you deploy.\n')
}

main().catch((e) => console.error('Failed:', e.message)).finally(() => prisma.$disconnect())
