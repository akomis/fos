import type { Product } from '../payload-types'

/** A cart item can be bought while its product is published and in stock. */
export const isPurchasable = (product: Product): boolean =>
  product.status === 'published' && (product.inventory ?? 1) > 0
