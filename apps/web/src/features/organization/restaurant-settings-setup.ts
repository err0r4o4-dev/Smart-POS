import { useQuery } from '@tanstack/react-query';
import { getSetup } from './setup-api';

export function restaurantSettingsSetupKey(
  user?: string,
  organization?: string,
) {
  return [
    'tenant',
    user,
    organization,
    'restaurant-setup',
    'offerings',
  ] as const;
}

export function useRestaurantSettingsSetup(
  user?: string,
  organization?: string,
) {
  return useQuery({
    queryKey: restaurantSettingsSetupKey(user, organization),
    queryFn: ({ signal }) =>
      getSetup({ organizationID: organization!, branchID: '' }, signal),
    enabled: Boolean(user && organization),
    retry: false,
    refetchOnWindowFocus: false,
  });
}
