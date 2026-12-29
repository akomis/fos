import { APIError, type CollectionBeforeDeleteHook, type PayloadRequest } from 'payload'
import type { Cart } from '../payload-types'
import { getStripe, isUnusablePaymentIntentError } from './payments'

/**
 * Make sure a cart's payment intent can no longer be paid. Throws when it has
 * already been paid, is being processed, or Stripe cannot be reached.
 */
const cancelCartPayment = async (cart: Cart, req: PayloadRequest): Promise<void> => {
  if (!cart.stripePaymentIntentId || cart.completedAt) return

  try {
    await getStripe().paymentIntents.cancel(cart.stripePaymentIntentId)
  } catch (error) {
    if (isUnusablePaymentIntentError(error)) return
    req.payload.logger.error({ err: error }, `Could not cancel the payment of cart ${cart.id}`)
    throw new APIError(
      `This product can't be deleted right now: the payment for cart ${cart.id} could not be cancelled, so it may already be paid. Try again in a few minutes, or archive the product instead.`,
      409,
    )
  }
}

const removeProduct = async (productId: number | string, req: PayloadRequest): Promise<void> => {
  const { docs: carts } = await req.payload.find({
    collection: 'carts',
    where: { 'items.product': { equals: productId } },
    depth: 0,
    pagination: false,
    req,
  })

  // Cancel every payment before changing any cart. A checkout page that is
  // still open could otherwise charge for a basket without this product.
  for (const cart of carts) {
    await cancelCartPayment(cart, req)
  }

  for (const cart of carts) {
    await req.payload.update({
      collection: 'carts',
      id: cart.id,
      data: {
        items: (cart.items ?? []).filter((item) => {
          const id = typeof item.product === 'object' ? item.product?.id : item.product
          return String(id) !== String(productId)
        }),
        // The payment route creates a new payment intent when there is none.
        // Completed carts keep theirs: it links them to their order.
        ...(cart.completedAt ? {} : { stripePaymentIntentId: null, stripeClientSecret: null }),
      },
      depth: 0,
      req,
    })
  }
}

/**
 * Cart items require a product, so the database refuses to delete a product
 * that is still in a cart. Orders are unaffected: they store a copy.
 */
export const removeProductFromCarts: CollectionBeforeDeleteHook = async ({ id, req, context }) => {
  // Bulk deletes run this hook for all products at once. Take turns, so two
  // products in the same cart don't overwrite each other's change.
  const previous = context.cartCleanup as Promise<void> | undefined
  const current = (previous ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => removeProduct(id, req))
  context.cartCleanup = current
  await current
}
