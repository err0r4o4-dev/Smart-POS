import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, House } from 'lucide-react';
import { useLanguage } from '../../app/language';

export interface MerchantBreadcrumbItem {
  label: string;
  to?: string;
  home?: boolean;
}

export function MerchantBreadcrumb({
  items,
}: {
  items: readonly MerchantBreadcrumbItem[];
}) {
  const { t } = useLanguage();

  return (
    <nav
      className="merchants-breadcrumb-row"
      aria-label={t('merchants.breadcrumbAria')}
    >
      <ol className="merchants-breadcrumb-list">
        {items.map((item, index) => {
          const isCurrent = index === items.length - 1 || !item.to;
          return (
            <Fragment key={`${item.label}-${index}`}>
              {index > 0 && (
                <li className="merchants-breadcrumb-sep" aria-hidden="true">
                  <ChevronRight size={14} />
                </li>
              )}
              <li className="merchants-breadcrumb-item">
                {isCurrent ? (
                  <span
                    className="merchants-breadcrumb-current"
                    aria-current="page"
                  >
                    {item.label}
                  </span>
                ) : (
                  <Link
                    className={`merchants-breadcrumb-link ${item.home ? 'is-home' : ''}`}
                    to={item.to!}
                  >
                    {item.home && (
                      <span
                        className="merchants-breadcrumb-home-icon"
                        aria-hidden="true"
                      >
                        <House size={14} />
                      </span>
                    )}
                    <span>{item.label}</span>
                  </Link>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
