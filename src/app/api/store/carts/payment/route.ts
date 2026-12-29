import { NextResponse } from 'next/server'
import { getPayloadClient } from '@/lib/payload'
import { getCartSession } from '@/lib/session'
import { logger } from '@/lib/logger'
import { isPurchasable } from '@/lib/cartAvailability'
import { getStripe, isUnusablePaymentIntentError, toCents } from '@/lib/payments'
import type Stripe from 'stripe'

export async function POST() {
  const log = logger.scope({ operation: 'payment.create', endpoint: '/api/store/carts/payment' })

  try {
    const cartId = await getCartSession()

    if (!cartId) {
      log.warn('No cart session for payment')
      return NextResponse.json({ error: 'No cart session' }, { status: 401 })
    }

    log.debug('Creating payment intent', { cartId })

    const payload = await getPayloadClient()

    const cart = await payload.findByID({
      collection: 'carts',
      id: cartId,
      depth: 2,
    })

    log.debug('Cart retrieved for payment', {
      cartId,
      hasEmail: !!cart.email,
      hasShippingAddress: !!cart.shippingAddress?.firstName,
      itemCount: cart.items?.length || 0,
      total: cart.total,
    })

    if (!cart.email || !cart.shippingAddress?.firstName) {
      log.warn('Cart missing required info for payment', { cartId })
      return NextResponse.json(
        { error: 'Cart missing required customer information' },
        { status: 400 },
      )
    }

    if (!cart.items || cart.items.length === 0) {
      log.warn('Cart is empty for payment', { cartId })
      return NextResponse.json({ error: 'Cart is empty' }, { status: 400 })
    }

    const unavailable = cart.items.flatMap((item) =>
      typeof item.product === 'object' && !isPurchasable(item.product) ? [item.product.title] : [],
    )
    if (unavailable.length > 0) {
      log.warn('Cart has unavailable items for payment', { cartId, unavailable })
      return NextResponse.json(
        { error: `No longer available: ${unavailable.join(', ')}` },
        { status: 409 },
      )
    }

    if (!cart.shippingOption) {
      log.warn('Cart has no shipping option for payment', { cartId })
      return NextResponse.json({ error: 'Please select a shipping option' }, { status: 400 })
    }

    // Create or update payment intent
    let paymentIntent: Stripe.PaymentIntent | undefined

    // Stripe expects amounts in cents
    const amountInCents = toCents(cart.total)

    log.debug('Calling Stripe API', {
      cartId,
      amountInCents,
      existingPaymentIntentId: cart.stripePaymentIntentId || null,
      action: cart.stripePaymentIntentId ? 'update' : 'create',
    })

    if (cart.stripePaymentIntentId) {
      // Update existing payment intent
      try {
        paymentIntent = await getStripe().paymentIntents.update(cart.stripePaymentIntentId, {
          amount: amountInCents,
          payment_method_types: ['card'],
        })
        log.debug('Stripe payment intent updated', {
          cartId,
          paymentIntentId: paymentIntent.id,
          status: paymentIntent.status,
        })
      } catch (stripeError) {
        if (isUnusablePaymentIntentError(stripeError)) {
          log.warn('Stale payment intent detected, will create new one', {
            cartId,
            stalePaymentIntentId: cart.stripePaymentIntentId,
          })
          // Clear the stale payment intent ID so we fall through to create a new one
          await payload.update({
            collection: 'carts',
            id: cartId,
            data: {
              stripePaymentIntentId: null,
              stripeClientSecret: null,
            },
          })
        } else {
          log.error('Stripe update failed', { cartId, paymentIntentId: cart.stripePaymentIntentId }, stripeError)
          throw stripeError
        }
      }
    }

    if (!paymentIntent) {
      // Create new payment intent
      try {
        paymentIntent = await getStripe().paymentIntents.create({
          amount: amountInCents,
          currency: 'eur',
          payment_method_types: ['card'],
          metadata: { cartId },
          receipt_email: cart.email || undefined,
        })
        log.debug('Stripe payment intent created', {
          cartId,
          paymentIntentId: paymentIntent.id,
          status: paymentIntent.status,
        })
      } catch (stripeError) {
        log.error('Stripe create failed', { cartId }, stripeError)
        throw stripeError
      }

      // Save payment intent ID to cart
      await payload.update({
        collection: 'carts',
        id: cartId,
        data: {
          stripePaymentIntentId: paymentIntent.id,
          stripeClientSecret: paymentIntent.client_secret,
        },
      })

      log.debug('Payment intent saved to cart', { cartId, paymentIntentId: paymentIntent.id })
    }

    // Clear an earlier decline so order completion does not mistake it for the
    // outcome of this attempt.
    if (cart.paymentStatus === 'failed') {
      await payload.update({
        collection: 'carts',
        id: cartId,
        data: { paymentStatus: 'pending' },
      })
    }

    log.info('Payment intent ready', {
      cartId,
      paymentIntentId: paymentIntent.id,
    })

    return NextResponse.json({
      client_secret: paymentIntent.client_secret,
      payment_intent_id: paymentIntent.id,
      amount: paymentIntent.amount,
    })
  } catch (error) {
    log.error('Failed to create payment intent', {}, error)
    return NextResponse.json({ error: 'Failed to create payment' }, { status: 500 })
  }
}
