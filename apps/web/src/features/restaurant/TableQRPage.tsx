import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useLanguage } from '../../app/language';
import { Button, Loading } from '../../components/ui/primitives';
import { StorefrontError, storefrontRequest } from '../../lib/storefront-api';
import { ShopCatalog } from '../storefront/ShopCatalog';
import type { TableCatalog } from '../storefront/table-catalog';
import { TableMenuLayout } from './TableMenuLayout';
import { validTableQR } from './table-qr-link';
import './table-qr.css';

type Restaurant = Pick<
  TableCatalog,
  'slug' | 'name' | 'menu' | 'cover_image_url'
>;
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

  const tableLabel =
    scan.status === 'ready'
      ? t('restaurant.dineInTable', { code: scan.table.code })
      : '';
  if (scan.status === 'ready' && scan.table.restaurant) {
    return (
      <ShopCatalog
        table={{
          ...scan.table.restaurant,
          restaurantID,
          tableToken: token,
          label: tableLabel,
          tableName:
            scan.table.name !== scan.table.code ? scan.table.name : undefined,
        }}
      />
    );
  }
  return (
    <TableMenuLayout tableLabel={tableLabel || undefined}>
      <section className="table-qr-card" aria-labelledby="table-qr-heading">
        <h1 id="table-qr-heading">
          {scan.status === 'ready'
            ? scan.table.name
            : t('restaurant.tableQRScanTitle')}
        </h1>
        {scan.status === 'loading' && (
          <Loading>{t('restaurant.tableQRChecking')}</Loading>
        )}
        {scan.status === 'ready' && (
          <>
            <p>{tableLabel}</p>
            <p>{t('restaurant.tableQROrderingUnavailable')}</p>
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
    </TableMenuLayout>
  );
}
