/**
 * Copies charged and refunded amounts from Stripe onto every order.
 *
 * Safe to re-run. Use it to backfill orders created before these fields
 * existed, or to recover from missed refund webhooks.
 *
 *   NODE_ENV=production yarn orders:sync-payments
 *
 * NODE_ENV=production stops Payload pushing schema changes to the database.
 */
import { getPayload } from 'payload'
import { syncOrderPayment } from '../lib/payments'
import config from '../payload.config'

const payload = await getPayload({ config })

const { docs: orders } = await payload.find({
  collection: 'orders',
  pagination: false,
  sort: 'id',
  depth: 0,
})

let failures = 0

for (const { displayId, stripePaymentIntentId } of orders) {
  if (!stripePaymentIntentId) {
    console.log(`${displayId}: skipped, no payment intent`)
    continue
  }

  try {
    const order = await syncOrderPayment(payload, stripePaymentIntentId)
    console.log(
      `${displayId}: total ${order?.total}, charged ${order?.amountCharged}, refunded ${order?.amountRefunded}, net ${order?.netTotal}`,
    )
  } catch (error) {
    failures++
    console.error(`${displayId}: failed`, error)
  }
}

process.exit(failures > 0 ? 1 : 0)
