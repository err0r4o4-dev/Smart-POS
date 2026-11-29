import { useLanguage } from '../app/language';
import type { ReactNode } from 'react';
import {
  Link,
  Outlet,
  useLocation,
  useMatch,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { paths } from '../app/routes';
import { LandingFooter } from '../features/landing/LandingFooter';
import { LandingHeader } from '../features/landing/LandingHeader';
import { useShopCart } from '../features/storefront/shop-cart';
import { CustomerHeader } from '../features/storefront/CustomerHeader';
import { VeloAssistantChat } from '../features/storefront/VeloAssistantChat';
import '../features/storefront/catalog.css';
import '../features/storefront/shop-directory.css';
import '../features/storefront/shop-customer.css';
import '../features/storefront/customer.css';

type TableStorefront = {
  children: ReactNode;
  cartCount: number;
  onViewCart: () => void;
};

export function StorefrontLayout({ table }: { table?: TableStorefront } = {}) {
  const { t, language } = useLanguage();

  const { slug } = useParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const directorySearch: unknown = state?.directorySearch;
  const returnToDirectory =
    typeof directorySearch === 'string' &&
    (directorySearch === '' || directorySearch.startsWith('?'));
  const [searchParams] = useSearchParams();
  const directory = !table && !slug && searchParams.get('view') !== 'cart';
  const shopIndex = useMatch({ path: paths.shop, end: true });
  const catalog = useMatch({ path: `${paths.shop}/:slug`, end: true });
  const discovery = Boolean(shopIndex) && directory;
  const tableQuery = searchParams.has('table')
    ? `?${searchParams.toString()}`
    : '';
  const cart = useShopCart(slug);
  return (
    <div
      className={
        'storefront-shell shop-directory-shell' +
        (slug || table
          ? ' shop-store-shell'
          : directory
            ? ' shop-discovery-shell'
            : '') +
        (catalog || table ? ' shop-catalog-shell' : '')
      }
      data-workspace="customer"
    >
      <a className="skip-link" href="#main-content">
        {t('pos.skipToContent')}
      </a>
      {directory ? (
        <LandingHeader variant="directory" />
      ) : (
        <CustomerHeader
          slug={slug}
          tableQuery={tableQuery}
          cartCount={table?.cartCount ?? cart.items.length}
          onViewTableCart={table?.onViewCart}
        />
      )}
      <main
        id="main-content"
        className={
          discovery
            ? 'storefront-content shop-public-index'
            : 'storefront-content'
        }
        tabIndex={-1}
      >
        {slug && (
          <Link
            className="shop-back-link"
            to={{
              pathname: paths.shop,
              search: returnToDirectory ? directorySearch : '',
            }}
            onClick={(event) => {
              if (
                !returnToDirectory ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                event.shiftKey
              )
                return;
              event.preventDefault();
              void navigate(-1);
            }}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            {returnToDirectory
              ? t('storefront.customer.backToResults')
              : language === 'th'
                ? 'ร้านค้าทั้งหมด'
                : 'All stores'}
          </Link>
        )}
        {table ? table.children : <Outlet />}
      </main>
      {discovery ? (
        <LandingFooter directory />
      ) : (
        <footer className="shop-directory-footer">
          <small>
            © {new Date().getFullYear()} VELOPOS · Smart POS Platform
          </small>
          <nav
            aria-label={
              language === 'th' ? 'ข้อมูลแพลตฟอร์ม' : 'Platform links'
            }
          >
            <Link to={paths.help}>
              {language === 'th' ? 'เงื่อนไขการให้บริการ' : 'Terms of Service'}
            </Link>
            <span aria-hidden="true">·</span>
            <Link to={paths.help}>
              {language === 'th' ? 'นโยบายความเป็นส่วนตัว' : 'Privacy Policy'}
            </Link>
          </nav>
        </footer>
      )}
      {!table && (
        <VeloAssistantChat
          scope={slug ? { mode: 'store', slug } : { mode: 'discovery' }}
        />
      )}
    </div>
  );
}
