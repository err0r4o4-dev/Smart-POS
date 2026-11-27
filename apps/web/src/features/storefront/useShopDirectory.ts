import { useQuery } from '@tanstack/react-query';
import {
  storefrontRequest,
  type ShopDirectoryEntry,
} from '../../lib/storefront-api';
import { enrichDirectoryEntries } from './storefront-profiles';

export function useShopDirectory() {
  return useQuery({
    queryKey: ['storefront-directory'],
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
