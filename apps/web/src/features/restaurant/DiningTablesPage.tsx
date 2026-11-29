import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  LayoutGrid,
  Pencil,
  Plus,
  QrCode,
  RotateCcw,
  Save,
  Users,
} from 'lucide-react';
import { useAuth } from '../../app/AuthProvider';
import { useLanguage } from '../../app/language';
import { useOrganization } from '../../app/OrganizationProvider';
import { paths } from '../../app/routes';
import { StandardPageHeader } from '../../components/ui/StandardPage';
import { Button, ErrorState, Loading } from '../../components/ui/primitives';
import { ApiError } from '../../lib/api';
import { organizationRequest } from '../../lib/organization-api';
import { IssuedTableQRCards } from '../organization/IssuedTableQRCards';
import { MFARequiredState } from '../organization/MFARequiredState';
import type { IssuedTableQRToken } from '../organization/setup-api';
import '../organization/settings.css';
import './dining-tables.css';

type Table = { code: string; name: string; seats: number; revision: string };
type Draft = { code?: string; name: string; seats: number; revision?: string };
type SavedTable = { table: Table; issued_qr?: IssuedTableQRToken };
const empty: Draft = { name: '', seats: 2 };

export function DiningTablesPage() {
  const { state } = useAuth();
  const tenant = useOrganization();
  const org = tenant.context?.organization;
  const session = state.session;
  if (
    !session ||
    !org ||
    org.business_type !== 'RESTAURANT' ||
    tenant.context?.membership.role !== 'OWNER' ||
    !tenant.can('organization.update')
  )
    return <Navigate to={paths.forbidden} replace />;
  return (
    <DiningTables
      key={JSON.stringify([session.user.id, org.id, tenant.branchID])}
      user={session.user.id}
      organization={org.id}
      branch={tenant.branchID}
      csrf={session.csrf_token}
    />
  );
}

function DiningTables({
  user,
  organization,
  branch,
  csrf,
}: {
  user: string;
  organization: string;
  branch: string;
  csrf: string;
}) {
  const { t } = useLanguage();
  const client = useQueryClient();
  const key = ['tenant', user, organization, branch, 'dining-tables'];
  const path =
    '/organizations/' +
    encodeURIComponent(organization) +
    '/restaurant/dining-tables';
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => organizationRequest<Table[]>(path, { signal }),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [draft, setDraft] = useState<Draft>(empty);
  const [rotate, setRotate] = useState<Table>();
  const [issued, setIssued] = useState<IssuedTableQRToken[]>([]);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>();
  const locked = useRef(false);
  const mounted = useRef(true);
  const form = useRef<HTMLFormElement>(null);
  const confirmation = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (rotate) confirmation.current?.focus();
  }, [rotate]);
  const requiresMFA = [query.error, error].some(
    (issue) => issue instanceof ApiError && issue.code === 'MFA_REQUIRED',
  );

  async function save(input: Draft, rotateQR = false) {
    if (locked.current || !csrf || query.isFetching || error) return;
    locked.current = true;
    setPending(true);
    setSaved(false);
    if (rotateQR)
      setIssued((items) => items.filter((item) => item.code !== input.code));
    try {
      const result = await organizationRequest<SavedTable>(path, {
        method: 'PUT',
        body: { ...input, ...(rotateQR ? { rotate_qr: true } : {}) },
        csrf,
      });
      if (!mounted.current) return;
      // Only table metadata belongs in the shared query cache.
      client.setQueryData<Table[]>(key, (tables) =>
        [
          ...(tables ?? []).filter((table) => table.code !== result.table.code),
          result.table,
        ].sort((a, b) =>
          a.code.localeCompare(b.code, undefined, { numeric: true }),
        ),
      );
      const returnedQR = result.issued_qr;
      if (returnedQR) setIssued((items) => [...items, returnedQR]);
      setDraft(empty);
      setRotate(undefined);
      setSaved(true);
      if (returnedQR) void query.refetch();
    } catch (failure) {
      if (mounted.current) setError(failure);
    } finally {
      locked.current = false;
      if (mounted.current) setPending(false);
    }
  }

  async function reload() {
    const result = await query.refetch();
    if (!mounted.current || !result.isSuccess) return;
    setDraft(empty);
    setRotate(undefined);
    setError(undefined);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = draft.name.trim();
    if (draft.revision && draft.code) {
      void save({
        ...draft,
        code: draft.code.trim().toUpperCase(),
        name: trimmedName,
      });
      return;
    }
    void save({ name: trimmedName, seats: draft.seats });
  }

  return (
    <div className="settings-page dining-tables">
      <StandardPageHeader
        icon={<QrCode size={24} />}
        title={t('restaurant.manageDiningTables')}
        description={t('restaurant.manageDiningTablesDescription')}
      />
      {query.isPending && <Loading />}
      {query.isError && !requiresMFA && !error && (
        <ErrorState
          message={t('restaurant.loadFailed')}
          retry={() => void query.refetch()}
        />
      )}
      {requiresMFA && <MFARequiredState newTab />}
      {(error || (requiresMFA && query.isError)) && (
        <div className="dining-tables-feedback">
          {Boolean(error) && (
            <p className="settings-toast settings-toast-error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{t('restaurant.diningTableSaveUnconfirmed')}</span>
            </p>
          )}
          <Button
            className="button-secondary"
            disabled={query.isFetching}
            onClick={() => void reload()}
          >
            {t('restaurant.availabilityReload')}
          </Button>
        </div>
      )}
      {saved && (
        <p className="settings-toast settings-toast-success" role="status">
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>{t('restaurant.diningTableSaved')}</span>
        </p>
      )}
      {issued.length > 0 && (
        <IssuedTableQRCards organizationID={organization} tokens={issued} />
      )}
      {query.data && !query.isError && (
        <div className="dining-tables-layout">
          <section
            className="settings-card"
            aria-labelledby="dining-table-list"
          >
            <div className="settings-card-header dining-table-card-header">
              <div className="dining-table-card-heading">
                <span className="settings-card-icon" aria-hidden="true">
                  <LayoutGrid size={18} />
                </span>
                <div>
                  <h2 id="dining-table-list" className="settings-card-title">
                    {t('restaurant.tablesTitle')}
                  </h2>
                  <p className="settings-card-subtitle">
                    {t('restaurant.manageDiningTablesDescription')}
                  </p>
                </div>
              </div>
              <span className="dining-table-count-pill">
                {query.data.length}
              </span>
            </div>
            {query.data.length === 0 && (
              <p className="dining-table-empty">{t('restaurant.noTables')}</p>
            )}
            <ul className="dining-table-list">
              {query.data.map((table) => {
                const isEditing =
                  draft.revision === table.revision &&
                  draft.code === table.code;
                return (
                  <li
                    key={table.code}
                    className={isEditing ? 'is-editing' : undefined}
                  >
                    <div className="dining-table-row">
                      <div className="dining-table-info">
                        <strong className="dining-table-name">
                          {table.name}
                        </strong>
                        <p className="dining-table-meta">
                          <span className="dining-table-code-badge">
                            {table.code}
                          </span>
                          <span className="dining-table-seats">
                            <Users size={13} aria-hidden="true" />
                            <span>
                              {t('restaurant.seats')}: {table.seats}
                            </span>
                          </span>
                        </p>
                      </div>
                      <div className="dining-table-actions">
                        <Button
                          className="button-secondary dining-table-btn"
                          disabled={pending || !!error}
                          aria-label={t('restaurant.editCode', {
                            code: table.code,
                          })}
                          onClick={() => {
                            setRotate(undefined);
                            setDraft(table);
                            form.current
                              ?.querySelector<HTMLInputElement>('[name="name"]')
                              ?.focus();
                          }}
                        >
                          <Pencil size={14} aria-hidden="true" />
                          <span>{t('catalog.edit')}</span>
                        </Button>
                        <Button
                          className="button-secondary dining-table-btn"
                          disabled={pending || !!error}
                          aria-label={t('restaurant.diningTableReplaceFor', {
                            code: table.code,
                          })}
                          onClick={() => setRotate(table)}
                        >
                          <RotateCcw size={14} aria-hidden="true" />
                          <span>
                            {t('restaurant.diningTableReplaceAction')}
                          </span>
                        </Button>
                      </div>
                    </div>
                    {rotate?.code === table.code && (
                      <div className="dining-table-confirm">
                        <p className="dining-table-confirm-text">
                          <AlertTriangle size={16} aria-hidden="true" />
                          <span>
                            {t('restaurant.diningTableReplaceWarning')}
                          </span>
                        </p>
                        <div className="dining-table-actions">
                          <button
                            ref={confirmation}
                            className="button button-secondary dining-table-btn"
                            type="button"
                            disabled={pending}
                            onClick={() => setRotate(undefined)}
                          >
                            {t('common.cancel')}
                          </button>
                          <Button
                            className="dining-table-btn"
                            disabled={pending || query.isFetching || !!error}
                            onClick={() => void save(rotate, true)}
                          >
                            {t('restaurant.diningTableReplaceAction')}
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
          <form
            className="settings-card dining-table-form-card"
            ref={form}
            onSubmit={submit}
          >
            <div className="settings-card-header">
              <span className="settings-card-icon" aria-hidden="true">
                {draft.revision ? <Pencil size={18} /> : <Plus size={18} />}
              </span>
              <div>
                <h2 className="settings-card-title">
                  {t(
                    draft.revision
                      ? 'restaurant.editTable'
                      : 'restaurant.addTable',
                  )}
                </h2>
                <p className="settings-card-subtitle">
                  {t('restaurant.name')} · {t('restaurant.seats')}
                </p>
              </div>
            </div>
            <fieldset disabled={pending || !!error || Boolean(rotate)}>
              {draft.revision && draft.code && (
                <p className="settings-help dining-table-editing-code">
                  {t('restaurant.tableCode')}:{' '}
                  <span className="dining-table-code-badge">{draft.code}</span>
                </p>
              )}
              <label className="settings-field-group">
                <span className="settings-label">{t('restaurant.name')}</span>
                <input
                  className="settings-input"
                  name="name"
                  required
                  maxLength={100}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              <label className="settings-field-group">
                <span className="settings-label">{t('restaurant.seats')}</span>
                <input
                  className="settings-input"
                  type="number"
                  required
                  min={1}
                  max={100}
                  value={draft.seats || ''}
                  onChange={(e) =>
                    setDraft({ ...draft, seats: Number(e.target.value) })
                  }
                />
              </label>
              <div className="dining-table-actions dining-table-form-actions">
                <Button
                  type="submit"
                  className="dining-table-submit-btn"
                  disabled={query.isFetching || !draft.name.trim()}
                >
                  <Save size={15} aria-hidden="true" />
                  <span>{t('restaurant.diningTableSave')}</span>
                </Button>
                {draft.revision && (
                  <Button
                    className="button-secondary"
                    onClick={() => setDraft(empty)}
                  >
                    {t('common.cancel')}
                  </Button>
                )}
              </div>
            </fieldset>
          </form>
        </div>
      )}
    </div>
  );
}
