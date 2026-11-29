import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useLanguage } from '../../app/language';
import { Button, Loading } from '../../components/ui/primitives';
import { moneyText } from '../../lib/pos-api';
import { StorefrontError, storefrontRequest } from '../../lib/storefront-api';
import { validTableQR } from './table-qr-link';
import './table-qr.css';

type MenuItem = { name: string; variant: string; category: string; price: string };
type Restaurant = { name: string; menu: MenuItem[] };
type Table = { code: string; name: string; restaurant?: Restaurant };
type Scan =
  | { status: 'loading' | 'invalid' | 'error' }
  | { status: 'ready'; table: Table };

export function TableQRPage() {
  const { restaurantId = '' } = useParams();
  const token = useLocation().hash.slice(1);
  return (
    <TableQRScan
      key={`${restaurantId}/${token}`}
      restaurantID={restaurantId}
      token={token}
    />
  );
}

function TableQRScan({
  restaurantID,
  token,
}: {
  restaurantID: string;
  token: string;
}) {
  const { t } = useLanguage();
  const valid = validTableQR(restaurantID, token);
  const [scan, setScan] = useState<Scan>({
    status: valid ? 'loading' : 'invalid',
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    void storefrontRequest<Table>('/table-qr/resolve', {
      body: { organization_id: restaurantID, table_token: token },
      signal: controller.signal,
    }).then(
      (table) => {
        if (controller.signal.aborted) return;
        setScan(
          typeof table?.code === 'string' && typeof table.name === 'string'
            ? { status: 'ready', table }
            : { status: 'error' },
        );
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setScan({
          status:
            error instanceof StorefrontError && error.status === 404
              ? 'invalid'
              : 'error',
        });
      },
    );
    return () => controller.abort();
  }, [attempt, restaurantID, token, valid]);

  const shop = scan.status === 'ready' ? scan.table.restaurant : undefined;
  return (
    <main className="table-qr-landing">
      <section
        className={shop ? 'table-qr-card table-qr-store' : 'table-qr-card'}
        aria-labelledby="table-qr-heading"
      >
        <h1 id="table-qr-heading">
          {scan.status === 'ready'
            ? shop?.name ?? scan.table.name
            : t('restaurant.tableQRScanTitle')}
        </h1>
        {scan.status === 'loading' && (
          <Loading>{t('restaurant.tableQRChecking')}</Loading>
        )}
        {scan.status === 'ready' && (
          <>
            <p>{t('restaurant.dineInTable', { code: scan.table.code })}</p>
            {shop && scan.table.name !== scan.table.code && (
              <p>{scan.table.name}</p>
            )}
            <p>{t('restaurant.tableQROrderingUnavailable')}</p>
            {shop && <TableMenu items={shop.menu} />}
          </>
        )}
        {scan.status === 'invalid' && (
          <p role="status">{t('restaurant.tableQRInvalid')}</p>
        )}
        {scan.status === 'error' && (
          <>
            <p role="alert">{t('restaurant.tableQRFailed')}</p>
            <Button
              className="button-secondary"
              onClick={() => {
                setScan({ status: 'loading' });
                setAttempt((current) => current + 1);
              }}
            >
              {t('restaurant.availabilityReload')}
            </Button>
          </>
        )}
      </section>
    </main>
  );
}

function TableMenu({ items }: { items: MenuItem[] }) {
  const { t } = useLanguage();
  const categories = new Map<string, MenuItem[]>();
  for (const item of items) {
    const category = categories.get(item.category);
    if (category) category.push(item);
    else categories.set(item.category, [item]);
  }
  return (
    <section className="table-qr-menu" aria-labelledby="table-qr-menu-heading">
      <h2 id="table-qr-menu-heading">{t('restaurant.tableQRMenu')}</h2>
      {items.length === 0 && <p>{t('restaurant.tableQRMenuEmpty')}</p>}
      {[...categories].map(([category, group]) => (
        <div key={category}>
          <h3>{category}</h3>
          <ul>
            {group.map((item, index) => (
              <li key={index}>
                <span>
                  <strong>{item.name}</strong>
                  {item.variant !== item.name && <small>{item.variant}</small>}
                </span>
                <span>฿{moneyText(item.price)}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
