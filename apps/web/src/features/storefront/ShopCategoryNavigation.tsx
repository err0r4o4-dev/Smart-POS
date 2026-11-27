import { useEffect, useId, useRef, type ReactNode } from 'react';
import {
  Check,
  ChevronDown,
  LayoutGrid,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useLanguage } from '../../app/language';
import './shop-category-navigation.css';

type Category = {
  value: string;
  label: string;
  icon?: LucideIcon;
  count?: number;
};

type Props = {
  label: string;
  categories: Category[];
  selected: string;
  onSelect: (value: string) => void;
  children?: ReactNode;
};

function CategoryButtons({ label, categories, selected, onSelect }: Props) {
  return (
    <div className="shop-category-options" role="group" aria-label={label}>
      {categories.map(({ value, label, icon: Icon, count }) => (
        <button
          key={value}
          type="button"
          aria-label={count === undefined ? undefined : `${label} ${count}`}
          aria-pressed={value === selected}
          onClick={() => onSelect(value)}
        >
          {Icon && <Icon size={17} aria-hidden="true" />}
          <span className="shop-category-name">{label}</span>
          {count !== undefined && (
            <span className="shop-category-count">{count}</span>
          )}
          {value === selected && <Check size={16} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

export function ShopCategorySidebar({ children, ...props }: Props) {
  return (
    <aside className="shop-category-sidebar" aria-label={props.label}>
      <h2 className="shop-category-title">{props.label}</h2>
      <CategoryButtons {...props} />
      {children}
    </aside>
  );
}

export function ShopCategorySheet({ children, ...props }: Props) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const selected = props.selected
    ? props.categories.find((category) => category.value === props.selected)
    : undefined;

  useEffect(() => {
    const desktop = window.matchMedia?.('(min-width: 1024px)');
    const closeOnDesktop = () => {
      if (desktop?.matches && dialog.current?.open) dialog.current.close();
    };
    desktop?.addEventListener('change', closeOnDesktop);
    return () => desktop?.removeEventListener('change', closeOnDesktop);
  }, []);

  return (
    <div className="shop-category-mobile">
      <button
        ref={trigger}
        className="shop-category-trigger"
        type="button"
        aria-label={
          selected ? `${props.label}: ${selected.label}` : props.label
        }
        aria-haspopup="dialog"
        aria-controls={id}
        onClick={() => dialog.current?.showModal()}
      >
        <LayoutGrid size={17} aria-hidden="true" />
        <span className="shop-category-name">
          {selected?.label ?? props.label}
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <dialog
        ref={dialog}
        id={id}
        className="shop-category-sheet"
        aria-labelledby={`${id}-title`}
        onClose={() => trigger.current?.focus()}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className="shop-category-sheet-inner">
          <header className="shop-category-sheet-heading">
            <h2 className="shop-category-title" id={`${id}-title`}>
              {props.label}
            </h2>
            <button
              type="button"
              className="shop-category-close"
              aria-label={t('storefront.customer.closeCategories')}
              onClick={() => dialog.current?.close()}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>
          <div className="shop-category-sheet-content">
            <CategoryButtons
              {...props}
              onSelect={(value) => {
                props.onSelect(value);
                dialog.current?.close();
              }}
            />
            {children}
          </div>
        </div>
      </dialog>
    </div>
  );
}
