import { queryOptions } from '@tanstack/react-query';
import { storefrontRequest, type OnlineOrder } from '../../lib/storefront-api';
import type { SavedOrder } from './shop-saved-orders';

export function savedOrderQuery({ slug, orderId, token }: SavedOrder) {
  return queryOptions({
    queryKey: ['storefront-saved-order', slug, orderId, token],
    queryFn: ({ signal }) =>
      storefrontRequest<OnlineOrder>(`/${encodeURIComponent(slug)}/track`, {
        body: { order_id: orderId, access_token: token },
        signal,
      }),
    retry: false,
    gcTime: 0,
  });
}
