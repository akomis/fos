import type { StripeWebhookHandler } from '@payloadcms/plugin-stripe/types'
import type Stripe from 'stripe'
import { syncOrderPayment } from '../lib/payments'

/** Handles every event that can change how much of a payment was refunded. */
export const refundChanged: StripeWebhookHandler<{
  data: { object: Stripe.Charge | Stripe.Refund }
}> = async ({ event, payload }) => {
  const { payment_intent: paymentIntent } = event.data.object
  const paymentIntentId = typeof paymentIntent === 'string' ? paymentIntent : paymentIntent?.id

  if (!paymentIntentId) {
    payload.logger.warn('Refund event is not linked to a PaymentIntent')
    return
  }

  try {
    const order = await syncOrderPayment(payload, paymentIntentId)

    if (!order) {
      payload.logger.warn(`Refund received but no order found for payment ${paymentIntentId}`)
      return
    }

    payload.logger.info(
      `Synced refund for ${order.displayId}: ${order.amountRefunded} EUR refunded, net ${order.netTotal} EUR`,
    )
  } catch (error) {
    payload.logger.error(`Error syncing refund for payment ${paymentIntentId}: ${error}`)
    throw error
  }
}
