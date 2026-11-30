import { useQuery } from '@tanstack/react-query';
import { requestData } from '../../lib/api';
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
      return Array.isArray(entries) ? enrichDirectoryEntries(entries) : entries;
    },
    retry: false,
  });
}

export function useMyShopDirectory(userID?: string) {
  return useQuery({
    queryKey: ['my-storefronts', userID ?? ''],
    enabled: Boolean(userID),
    queryFn: async ({ signal }) => {
      const entries = await requestData<ShopDirectoryEntry[]>(
        '/api/v1/storefronts/mine',
        { signal },
      );
      return Array.isArray(entries) ? enrichDirectoryEntries(entries) : entries;
    },
    retry: false,
  });
}
