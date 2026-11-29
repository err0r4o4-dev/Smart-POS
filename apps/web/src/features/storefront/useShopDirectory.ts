import { useQuery } from '@tanstack/react-query';
import {
  storefrontRequest,
  type ShopDirectoryEntry,
} from '../../lib/storefront-api';
import { enrichDirectoryEntries } from './storefront-profiles';

export function useShopDirectory(enabled = true) {
  return useQuery({
    queryKey: ['storefront-directory'],
    enabled,
    queryFn: async ({ signal }) => {
      const entries = await storefrontRequest<ShopDirectoryEntry[]>('', {
        signal,
        storeMode: () => {},
      });
      return Array.isArray(entries)
        ? enrichDirectoryEntries(entries)
        : entries;
    },
    retry: false,
  });
}
