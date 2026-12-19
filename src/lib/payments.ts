import type { Payload } from 'payload'
import Stripe from 'stripe'
import type { Cart, Order } from '../payload-types'

/** Smallest amount Stripe accepts for a EUR charge. */
const MIN_CHARGE_CENTS = 50

let stripeClient: Stripe | undefined

export const getStripe = (): Stripe => {
  stripeClient ??= new Stripe(process.env.STRIPE_API_KEY!, {
    apiVersion: '2025-11-17.clover' as Stripe.LatestApiVersion,
  })
  return stripeClient
}

export const toCents = (amount: number | null | undefined): number =>
  Math.round((amount || 0) * 100)

export const fromCents = (cents: number): number => cents / 100

/**
 * True when a cart points at a payment intent that can never be paid: it
 * belongs to another Stripe environment (test vs live) or was canceled.
 */
export const isUnusablePaymentIntentError = (error: unknown): boolean =>
  error instanceof Stripe.errors.StripeInvalidRequestError &&
  (error.code === 'resource_missing' || error.payment_intent?.status === 'canceled')

/**
 * Keep the cart's payment intent on the cart's current total, so the customer
 * is never charged for a basket they have since changed.
 *
 * Errors propagate on purpose. This runs inside the cart update's transaction,
 * so a basket whose payment intent can no longer change (e.g. it has just been
 * paid) is rolled back instead of drifting from what was charged.
 */
export const syncCartPaymentIntent = async (cart: Cart): Promise<void> => {
  if (!cart.stripePaymentIntentId || cart.completedAt || cart.paymentStatus === 'succeeded') {
    return
  }

  const amount = toCents(cart.total)

  // An emptied basket has no valid amount. The payment route refuses to take
  // payment for it, so there is nothing to keep in step.
  if (amount < MIN_CHARGE_CENTS) return

  try {
    await getStripe().paymentIntents.update(cart.stripePaymentIntentId, { amount })
  } catch (error) {
    // The payment route replaces these before the customer can pay.
    if (isUnusablePaymentIntentError(error)) return
    throw error
  }
}

/**
 * Copy what Stripe charged and refunded for a payment onto its order.
 *
 * Reads the current state from Stripe rather than trusting the event payload,
 * so it is safe to run repeatedly and for events delivered out of order.
 * Returns null when no order exists for the payment.
 */
export const syncOrderPayment = async (
  payload: Payload,
  paymentIntentId: string,
): Promise<Order | null> => {
  const { docs } = await payload.find({
    collection: 'orders',
    where: { stripePaymentIntentId: { equals: paymentIntentId } },
    limit: 1,
    depth: 0,
  })
  const order = docs[0]
  if (!order) return null

  const stripe = getStripe()
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId)

  let refundedCents = 0
  for await (const refund of stripe.refunds.list({
    payment_intent: paymentIntentId,
    limit: 100,
  })) {
    // Failed and canceled refunds never reached the customer.
    if (refund.status === 'failed' || refund.status === 'canceled') continue
    refundedCents += refund.amount
  }

  return payload.update({
    collection: 'orders',
    id: order.id,
    data: {
      amountCharged: fromCents(paymentIntent.amount_received),
      amountRefunded: fromCents(refundedCents),
    },
    depth: 0,
  })
}
