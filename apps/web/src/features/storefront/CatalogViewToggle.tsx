import { Grid2X2, List } from 'lucide-react';
import { useLanguage } from '../../app/language';
import { Button } from '../../components/ui/primitives';

import './catalog-view-toggle.css';

export type CatalogView = 'grid' | 'list';

export function CatalogViewToggle({
  label,
  view,
  onChange,
}: {
  label: string;
  view: CatalogView;
  onChange: (view: CatalogView) => void;
}) {
  const { t } = useLanguage();

  return (
    <div className="catalog-view-toggle" role="group" aria-label={label}>
      <Button
        aria-label={t('storefront.gridView')}
        aria-pressed={view === 'grid'}
        onClick={() => onChange('grid')}
      >
        <Grid2X2 size={18} aria-hidden="true" />
      </Button>
      <Button
        aria-label={t('storefront.listView')}
        aria-pressed={view === 'list'}
        onClick={() => onChange('list')}
      >
        <List size={19} aria-hidden="true" />
      </Button>
    </div>
  );
}
