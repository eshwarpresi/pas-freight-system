require('dotenv').config()
const { PrismaClient } = require('@prisma/client')

const prisma = new PrismaClient()

async function main() {
  const model = prisma.shipment
  if (!model) {
    const names = Object.keys(prisma).filter((k) => !k.startsWith('_') && !k.startsWith('$'))
    console.log('Could not find a "shipment" model. Models in this database:', names.join(', '))
    return
  }

  const rows = await model.groupBy({
    by: ['currentStatus'],
    where: { isArchived: false, NOT: { currentStatus: 'CANCELLED' } },
    _count: { _all: true },
  })

  rows.sort((a, b) => b._count._all - a._count._all)
  let total = 0
  console.log('\nIn-progress shipments by status\n-------------------------------')
  for (const r of rows) {
    total += r._count._all
    console.log(String(r._count._all).padStart(6), ' ', r.currentStatus)
  }
  console.log('-------------------------------')
  console.log(String(total).padStart(6), ' TOTAL\n')
}

main()
  .catch((e) => console.error('Failed:', e.message))
  .finally(() => prisma.$disconnect())
