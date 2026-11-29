const restaurantIDPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const tableTokenPattern = /^[a-f0-9]{64}$/;

export const tableQRRoute = '/table/:restaurantId';

export function validTableQR(restaurantID: string, token: string) {
  return (
    restaurantIDPattern.test(restaurantID) && tableTokenPattern.test(token)
  );
}

export function tableQRLink(
  origin: string,
  restaurantID: string,
  token: string,
) {
  if (!validTableQR(restaurantID, token)) return null;
  const url = new URL(`/table/${restaurantID}`, origin);
  url.hash = token;
  return url.href;
}
