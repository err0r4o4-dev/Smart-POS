import { useLanguage } from '../../app/language';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Pencil, Plus, Search } from 'lucide-react';
import { Button, Card, Tag } from '../../components/ui/primitives';
import { QueryFeedback } from '../../components/feedback/QueryFeedback';
import type {
  CatalogPage,
  Taxonomy,
  TaxonomyInput,
} from '../../lib/catalog-api';
import {
  CatalogError,
  CatalogField,
  CatalogHeader,
  CatalogStatusFilter,
  StatusSelect,
  TaxonomySelect,
  Pagination,
} from './CatalogUI';
import {
  useCatalog,
  useCatalogQuery,
  useTaxonomyOptions,
} from './catalog-hooks';
import './menu-list.css';

type Kind = 'categories' | 'brands' | 'units';
const labels = {
  categories: 'catalog.categories',
  brands: 'catalog.brands',
  units: 'catalog.units',
} as const;

function statusTone(status: string): 'success' | 'amber' | 'neutral' {
  if (status === 'ACTIVE') return 'success';
  if (status === 'INACTIVE') return 'amber';
  return 'neutral';
}
const permissions = {
  categories: 'catalog.category.manage',
  brands: 'catalog.brand.manage',
  units: 'catalog.unit.manage',
};
function blank(kind: Kind): TaxonomyInput {
  return {
    name: '',
    description: '',
    status: 'ACTIVE',
    revision: 0,
    ...(kind === 'categories' ? { parent_id: null } : {}),
    ...(kind === 'units'
      ? {
          code: '',
          unit_type: 'COUNT',
          base_unit_id: null,
          conversion_factor: '1',
        }
      : {}),
  };
}
function inputOf(item: Taxonomy, kind: Kind): TaxonomyInput {
  return {
    ...blank(kind),
    name: item.name,
    description: item.description,
    status: item.status,
    revision: item.revision,
    ...(kind === 'categories' ? { parent_id: item.parent_id ?? null } : {}),
    ...(kind === 'units'
      ? {
          code: item.code,
          unit_type: item.unit_type,
          base_unit_id: item.base_unit_id ?? null,
          conversion_factor: item.conversion_factor,
        }
      : {}),
  };
}
export function TaxonomyPage({ kind }: { kind: Kind }) {
  const { t, labelCode } = useLanguage();

  const catalog = useCatalog();
  const allowed = catalog.tenant.can(permissions[kind]);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [editor, setEditor] = useState<{ item: Taxonomy | null } | null>(null);
  const [saved, setSaved] = useState(false);
  const dialogTrigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const query = useCatalogQuery<CatalogPage<Taxonomy>>(
    `/${kind}?page=${page}&page_size=20&search=${encodeURIComponent(search)}&status=${status}`,
  );
  const options = useTaxonomyOptions(kind);
  const rowOffset = query.data
    ? (query.data.page - 1) * query.data.page_size
    : 0;

  function openEditor(trigger: HTMLButtonElement, item: Taxonomy | null) {
    dialogTrigger.current = trigger;
    setSaved(false);
    setEditor({ item });
  }

  function closeEditor() {
    setEditor(null);
    const trigger = dialogTrigger.current;
    (trigger?.isConnected ? trigger : searchInput.current)?.focus();
  }

  async function save(item: Taxonomy | null, value: TaxonomyInput) {
    await catalog.request(
      `/${kind}${item ? `/${item.id}` : ''}`,
      item ? 'PATCH' : 'POST',
      value,
    );
    await catalog.refresh();
    setSaved(true);
  }

  return (
    <div className="catalog-page sales-page menu-list-page menu-taxonomy-page">
      <CatalogHeader title={t(labels[kind])} showDescription={false}>
        {allowed && (
          <Button
            aria-haspopup="dialog"
            onClick={(event) => openEditor(event.currentTarget, null)}
          >
            <Plus size={16} aria-hidden="true" />
            {t('catalog.addValue0', { value0: t(labels[kind]) })}
          </Button>
        )}
      </CatalogHeader>
      <Card className="sales-table-card">
        <div className="menu-filter-bar">
          <div className="menu-search">
            <Search className="menu-search-icon" aria-hidden="true" />
            <input
              ref={searchInput}
              type="search"
              aria-label={t('catalog.searchValue0', {
                value0: t(labels[kind]),
              })}
              placeholder={t('catalog.searchValue0', {
                value0: t(labels[kind]),
              })}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <CatalogStatusFilter
            value={status}
            onChange={(next) => {
              setStatus(next);
              setPage(1);
            }}
          />
        </div>
        <QueryFeedback
          loading={query.isFetching || options.isFetching}
          error={query.error ?? options.error}
          retry={() => {
            if (query.error) void query.refetch();
            if (options.error) void options.refetch();
          }}
        />
        {query.data && (
          <>
            <div
              className="catalog-table-wrap table-scroll sales-history-table"
              tabIndex={0}
              role="region"
              aria-label={t(labels[kind])}
            >
              <table className="catalog-table record-table">
                <thead>
                  <tr>
                    <th scope="col" className="menu-row-number">
                      {t('catalog.rowNumber')}
                    </th>
                    <th scope="col">{t('common.name')}</th>
                    <th scope="col">{t('auth.status')}</th>
                    {allowed && <th scope="col">{t('catalog.manage')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {query.data.items.map((item, index) => (
                    <tr key={item.id}>
                      <td className="menu-row-number">
                        {rowOffset + index + 1}
                      </td>
                      <td>
                        <div className="menu-taxonomy-name">
                          <strong>{item.name}</strong>
                          {kind === 'units' && (
                            <>
                              <small className="sales-secondary">
                                {item.code} · {labelCode(item.unit_type)}
                              </small>
                              <small className="sales-secondary">
                                {t('catalog.conversion')}:{' '}
                                {item.conversion_factor}{' '}
                                {item.base_unit_id
                                  ? `× ${options.data?.find((unit) => unit.id === item.base_unit_id)?.name ?? t('catalog.baseUnit')}`
                                  : t('catalog.baseUnit')}
                              </small>
                            </>
                          )}
                          {item.description && (
                            <small className="sales-secondary">
                              {item.description}
                            </small>
                          )}
                          {kind === 'categories' && item.parent_id && (
                            <small className="sales-secondary">
                              {t('catalog.parentCategory')}{' '}
                              {options.data?.find(
                                (parent) => parent.id === item.parent_id,
                              )?.name ?? item.parent_id}
                            </small>
                          )}
                        </div>
                      </td>
                      <td>
                        <Tag tone={statusTone(item.status)}>
                          <span>{labelCode(item.status)}</span>
                        </Tag>
                      </td>
                      {allowed && (
                        <td>
                          <Button
                            className="button-secondary menu-taxonomy-edit"
                            aria-label={`${t('catalog.edit')} ${item.name}`}
                            aria-haspopup="dialog"
                            onClick={(event) =>
                              openEditor(event.currentTarget, item)
                            }
                          >
                            <Pencil size={14} aria-hidden="true" />
                            <span>{t('catalog.edit')}</span>
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!query.data.items.length && (
              <p className="sales-empty-message" role="status">
                {t('catalog.noneYet')}
                {t(labels[kind])}
              </p>
            )}
            <Pagination page={page} total={query.data.total} change={setPage} />
          </>
        )}
      </Card>
      {saved && <p role="status">{t('catalog.saved')}</p>}
      {allowed && editor && (
        <TaxonomyForm
          key={editor.item?.id ?? kind}
          kind={kind}
          editing={editor.item}
          options={options.data ?? []}
          save={(value) => save(editor.item, value)}
          onClose={closeEditor}
        />
      )}
    </div>
  );
}

function TaxonomyForm({
  kind,
  editing,
  options,
  save,
  onClose,
}: {
  kind: Kind;
  editing: Taxonomy | null;
  options: Taxonomy[];
  save: (value: TaxonomyInput) => Promise<void>;
  onClose: () => void;
}) {
  const { t, labelCode } = useLanguage();
  const [value, setValue] = useState(() =>
    editing ? inputOf(editing, kind) : blank(kind),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const titleID = useId();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  function close() {
    dialog.current?.close();
    onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await save(value);
      close();
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : t('catalog.unableToSave'),
      );
    } finally {
      setBusy(false);
    }
  }

  const fields = (
    <form onSubmit={(event) => void submit(event)}>
      <fieldset className="menu-taxonomy-fields" disabled={busy}>
        <div className="tenant-form-grid">
          <CatalogField
            label={t('catalog.value0Name', { value0: t(labels[kind]) })}
            required
            value={value.name}
            change={(name) => setValue({ ...value, name })}
          />
          <StatusSelect
            value={value.status}
            archive={!!editing}
            change={(next) => setValue({ ...value, status: next })}
          />
          <CatalogField
            label={t('catalog.value0Description', {
              value0: t(labels[kind]),
            })}
            value={value.description}
            maxLength={2000}
            change={(description) => setValue({ ...value, description })}
          />
          {kind === 'categories' && (
            <TaxonomySelect
              label={t('catalog.parentCategory2')}
              value={value.parent_id ?? null}
              items={options.filter((item) => item.id !== editing?.id)}
              change={(parent_id) => setValue({ ...value, parent_id })}
            />
          )}
          {kind === 'units' && (
            <>
              <CatalogField
                label={t('catalog.unitCode')}
                required
                maxLength={50}
                value={value.code ?? ''}
                change={(code) => setValue({ ...value, code })}
              />
              <label className="tenant-field">
                {t('catalog.unitType')}
                <select
                  value={value.unit_type}
                  onChange={(event) =>
                    setValue({ ...value, unit_type: event.target.value })
                  }
                >
                  {['COUNT', 'WEIGHT', 'VOLUME', 'PACKAGING'].map((item) => (
                    <option key={item} value={item}>
                      {labelCode(item)}
                    </option>
                  ))}
                </select>
              </label>
              <TaxonomySelect
                label={t('catalog.baseUnit')}
                value={value.base_unit_id ?? null}
                items={options.filter(
                  (item) => !item.base_unit_id && item.id !== editing?.id,
                )}
                change={(base_unit_id) =>
                  setValue({
                    ...value,
                    base_unit_id,
                    conversion_factor: base_unit_id
                      ? value.conversion_factor
                      : '1',
                  })
                }
              />
              <CatalogField
                label={t('catalog.baseUnitsPer1Unit')}
                required
                value={value.conversion_factor ?? '1'}
                change={(conversion_factor) =>
                  setValue({ ...value, conversion_factor })
                }
              />
            </>
          )}
        </div>
        {kind === 'units' && (
          <p className="notice">
            {t('catalog.conversionIsExactMetadata6DecimalPlaces')}
          </p>
        )}
        <CatalogError error={error} />
      </fieldset>
      <div className="catalog-actions">
        <Button className="button-secondary" disabled={busy} onClick={close}>
          {t(editing ? 'catalog.cancelEditing' : 'common.cancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy
            ? t('catalog.saving')
            : t('catalog.saveValue0', { value0: t(labels[kind]) })}
        </Button>
      </div>
    </form>
  );

  return (
    <dialog
      ref={dialog}
      className="menu-taxonomy-dialog"
      aria-labelledby={titleID}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <h2 id={titleID}>
        {editing
          ? t('catalog.editValue02', { value0: editing.name })
          : t('catalog.addValue0', { value0: t(labels[kind]) })}
      </h2>
      {fields}
    </dialog>
  );
}
