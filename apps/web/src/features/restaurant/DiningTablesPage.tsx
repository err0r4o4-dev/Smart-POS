import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { QrCode } from 'lucide-react';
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
type Draft = Omit<Table, 'revision'> & { revision?: string };
type SavedTable = { table: Table; issued_qr?: IssuedTableQRToken };
const empty: Draft = { code: '', name: '', seats: 2 };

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
        ].sort((a, b) => a.code.localeCompare(b.code)),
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
    void save({
      ...draft,
      code: draft.code.trim().toUpperCase(),
      name: draft.name.trim(),
    });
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
        <>
          {Boolean(error) && (
            <p role="alert">{t('restaurant.diningTableSaveUnconfirmed')}</p>
          )}
          <Button
            className="button-secondary"
            disabled={query.isFetching}
            onClick={() => void reload()}
          >
            {t('restaurant.availabilityReload')}
          </Button>
        </>
      )}
      {saved && <p role="status">{t('restaurant.diningTableSaved')}</p>}
      {issued.length > 0 && (
        <IssuedTableQRCards organizationID={organization} tokens={issued} />
      )}
      {query.data && !query.isError && (
        <div className="dining-tables-layout">
          <section
            className="settings-card settings-card-body"
            aria-labelledby="dining-table-list"
          >
            <h2 id="dining-table-list">{t('restaurant.tablesTitle')}</h2>
            {query.data.length === 0 && <p>{t('restaurant.noTables')}</p>}
            <ul className="dining-table-list">
              {query.data.map((table) => (
                <li key={table.code}>
                  <div>
                    <strong>{table.name}</strong>
                    <p>
                      {table.code} · {t('restaurant.seats')}: {table.seats}
                    </p>
                  </div>
                  <div className="dining-table-actions">
                    <Button
                      className="button-secondary"
                      disabled={pending || !!error}
                      onClick={() => {
                        setRotate(undefined);
                        setDraft(table);
                        form.current
                          ?.querySelector<HTMLInputElement>('[name="name"]')
                          ?.focus();
                      }}
                    >
                      {t('restaurant.editCode', { code: table.code })}
                    </Button>
                    <Button
                      className="button-secondary"
                      disabled={pending || !!error}
                      onClick={() => setRotate(table)}
                    >
                      {t('restaurant.diningTableReplaceFor', {
                        code: table.code,
                      })}
                    </Button>
                  </div>
                  {rotate?.code === table.code && (
                    <div className="dining-table-confirm">
                      <p>{t('restaurant.diningTableReplaceWarning')}</p>
                      <div className="dining-table-actions">
                        <button
                          ref={confirmation}
                          className="button button-secondary"
                          type="button"
                          disabled={pending}
                          onClick={() => setRotate(undefined)}
                        >
                          {t('common.cancel')}
                        </button>
                        <Button
                          disabled={pending || query.isFetching || !!error}
                          onClick={() => void save(rotate, true)}
                        >
                          {t('restaurant.diningTableReplaceAction')}
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <form
            className="settings-card settings-card-body"
            ref={form}
            onSubmit={submit}
          >
            <h2>
              {t(
                draft.revision ? 'restaurant.editTable' : 'restaurant.addTable',
              )}
            </h2>
            <fieldset disabled={pending || !!error || Boolean(rotate)}>
              <label className="settings-field-group">
                {t('restaurant.tableCode')}
                <input
                  className="settings-input"
                  required
                  maxLength={40}
                  pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,39}"
                  value={draft.code}
                  readOnly={!!draft.revision}
                  onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                />
              </label>
              <label className="settings-field-group">
                {t('restaurant.name')}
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
                {t('restaurant.seats')}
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
              <div className="dining-table-actions">
                <Button
                  type="submit"
                  disabled={query.isFetching || !draft.name.trim()}
                >
                  {t('restaurant.diningTableSave')}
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
