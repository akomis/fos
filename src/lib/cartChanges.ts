import { toast } from "@/hooks/use-toast";
import type { Cart } from "@/lib/store";

/** Titles of products in `previous` that are gone from `latest`. */
export const getRemovedTitles = (
  previous: Cart | undefined,
  latest: Cart
): string[] => {
  const productId = (item: Cart["items"][number]) =>
    String(typeof item.product === "object" ? item.product?.id : item.product);
  const remaining = new Set((latest.items ?? []).map(productId));

  return (previous?.items ?? [])
    .filter((item) => !remaining.has(productId(item)))
    .map((item) =>
      typeof item.product === "object" ? item.product.title : "An item"
    );
};

/** Tell the customer which items left their cart. Returns whether any did. */
export const notifyRemovedItems = (titles: string[], note = ""): boolean => {
  if (titles.length === 0) return false;
  toast({
    title: "Your basket was updated",
    description:
      `No longer available and removed: ${titles.join(", ")}. ${note}`.trim(),
    variant: "destructive",
  });
  return true;
};
