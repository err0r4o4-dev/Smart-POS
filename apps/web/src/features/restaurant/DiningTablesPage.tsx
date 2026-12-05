import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Swal from 'sweetalert2';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Trash2,
  Info,
  LayoutGrid,
  Pencil,
  Plus,
  QrCode,
  Save,
} from 'lucide-react';
import { useAuth } from '../../app/AuthProvider';
import { useLanguage } from '../../app/language';
import { useOrganization } from '../../app/OrganizationProvider';
import { paths } from '../../app/routes';
import { StandardPageHeader } from '../../components/ui/StandardPage';
import { Button, ErrorState, Loading } from '../../components/ui/primitives';
import { ApiError } from '../../lib/api';
import { organizationRequest } from '../../lib/organization-api';
import {
  buildTableQRCard,
  downloadTableQRCard,
  isLocalQRHost,
  type TableQRCardData,
} from '../organization/IssuedTableQRCards';
import { MFARequiredState } from '../organization/MFARequiredState';
import type { IssuedTableQRToken } from '../organization/setup-api';
import '../organization/settings.css';
import './dining-tables.css';
import '../../styles/settings-surfaces.css';

type Table = { code: string; name: string; seats: number; revision: string };
type Draft = { code?: string; name: string; revision?: string };
type SavedTable = { table: Table; issued_qr?: IssuedTableQRToken };
const empty: Draft = { name: '' };
const generatedTableCode = /^TABLE_(\d+)$/i;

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
  const [formOpen, setFormOpen] = useState(false);
  const [qrTable, setQRTable] = useState<Table | null>(null);
  const [issued, setIssued] = useState<IssuedTableQRToken | null>(null);
  const [downloadingID, setDownloadingID] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>();
  const locked = useRef(false);
  const mounted = useRef(true);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogTrigger = useRef<HTMLButtonElement>(null);
  const dialogTitleID = useId();
  const dialogOpen = formOpen || !!qrTable;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialogOpen && dialog && !dialog.open) {
      dialog.showModal();
    } else if (!dialogOpen && dialog?.open) {
      dialog.close();
      const trigger = dialogTrigger.current;
      if (trigger?.isConnected && !trigger.disabled) trigger.focus();
      else heading.current?.focus();
    }
  }, [dialogOpen]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function formatTableCode(code: string, order?: number) {
    const match = generatedTableCode.exec(code.trim());
    if (match) {
      return t('restaurant.diningTableOrderLabel', {
        number: order ?? match[1],
      });
    }
    return code;
  }

  const { origin, hostname } = window.location;
  const localOnly = isLocalQRHost(hostname);

  async function handleDownload(card: TableQRCardData) {
    setDownloadingID(card.id);
    try {
      await downloadTableQRCard(card);
    } finally {
      if (mounted.current) {
        setDownloadingID((current) => (current === card.id ? null : current));
      }
    }
  }
  const requiresMFA = [query.error, error].some(
    (issue) => issue instanceof ApiError && issue.code === 'MFA_REQUIRED',
  );

  async function save(input: Draft, rotateQR = false) {
    if (locked.current || !csrf || query.isFetching || error) return;
    locked.current = true;
    setPending(true);
    setSaved(false);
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
        ].sort((a, b) => {
          const group =
            Number(generatedTableCode.test(b.code)) -
            Number(generatedTableCode.test(a.code));
          return (
            group || a.code.localeCompare(b.code, undefined, { numeric: true })
          );
        }),
      );
      const returnedQR = result.issued_qr;
      if (rotateQR && returnedQR) setIssued(returnedQR);
      setDraft(empty);
      if (!rotateQR) setFormOpen(false);
      setSaved(true);
      if (returnedQR) void query.refetch();
    } catch (failure) {
      if (mounted.current) setError(failure);
    } finally {
      locked.current = false;
      if (mounted.current) setPending(false);
    }
  }

  async function deleteTable(table: Table) {
    const result = await Swal.fire({
      title: t('restaurant.diningTableDeleteConfirm', { name: table.name }),
      text: t('restaurant.diningTableDeleteWarning'),
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: t('restaurant.diningTableDelete'),
      cancelButtonText: t('common.cancel'),
      confirmButtonColor: '#dc2626',
    });
    if (!result.isConfirmed || locked.current || !csrf) return;
    locked.current = true;
    setPending(true);
    setSaved(false);
    setError(undefined);
    try {
      await organizationRequest(path, {
        method: 'DELETE',
        body: { code: table.code, revision: table.revision },
        csrf,
      });
      if (!mounted.current) return;
      client.setQueryData<Table[]>(key, (tables) =>
        (tables ?? []).filter((t) => t.code !== table.code),
      );
      if (draft.code === table.code) {
        setDraft(empty);
        setFormOpen(false);
      }
      await Swal.fire({
        title: t('restaurant.diningTableDeleted'),
        icon: 'success',
        timer: 2000,
        showConfirmButton: false,
      });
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
    closeDialog();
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
    void save({ name: trimmedName });
  }

  function closeDialog() {
    setDraft(empty);
    setFormOpen(false);
    setQRTable(null);
    setIssued(null);
  }

  const qrCode = qrTable
    ? formatTableCode(
        qrTable.code,
        (query.data?.findIndex((table) => table.code === qrTable.code) ?? -1) +
          1 || undefined,
      )
    : '';
  const qrCard =
    issued && qrTable
      ? buildTableQRCard(origin, organization, issued, qrCode)
      : null;
  const tableForm = (
    <form className="settings-card dining-table-form-card" onSubmit={submit}>
      <h2 className="settings-card-title" id={dialogTitleID}>
        {t(draft.revision ? 'restaurant.editTable' : 'restaurant.addTable')}
      </h2>
      <fieldset disabled={pending || !!error}>
        {draft.revision && draft.code && (
          <p className="settings-help dining-table-editing-code">
            {t('restaurant.tableCode')}:{' '}
            <span className="dining-table-code-badge">
              {formatTableCode(draft.code)}
            </span>
          </p>
        )}
        <label className="settings-field-group">
          <span className="settings-label">
            {t('restaurant.diningTableName')}
          </span>
          <input
            className="settings-input"
            name="name"
            required
            maxLength={100}
            value={draft.name}
            onChange={(event) =>
              setDraft({ ...draft, name: event.target.value })
            }
          />
        </label>
      </fieldset>
      <div className="dining-table-actions dining-table-form-actions">
        <Button
          className="button-secondary"
          disabled={pending}
          onClick={closeDialog}
        >
          {t('common.cancel')}
        </Button>
        <Button
          type="submit"
          className="dining-table-submit-btn"
          disabled={
            pending || !!error || query.isFetching || !draft.name.trim()
          }
        >
          <Save size={15} aria-hidden="true" />
          <span>{t('restaurant.diningTableSave')}</span>
        </Button>
      </div>
    </form>
  );

  return (
    <div className="settings-page dining-tables standard-settings">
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
      {requiresMFA && !dialogOpen && <MFARequiredState newTab />}
      {!dialogOpen && (error || (requiresMFA && query.isError)) && (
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
                  <h2
                    ref={heading}
                    tabIndex={-1}
                    id="dining-table-list"
                    className="settings-card-title"
                  >
                    {t('restaurant.tablesTitle')}
                  </h2>
                </div>
              </div>
              <div className="dining-table-header-actions">
                <span className="dining-table-count-pill">
                  {query.data.length}
                </span>
                <Button
                  disabled={pending || !!error}
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    dialogTrigger.current = event.currentTarget;
                    setDraft(empty);
                    setFormOpen(true);
                  }}
                >
                  <Plus size={15} aria-hidden="true" />
                  {t('restaurant.addTable')}
                </Button>
              </div>
            </div>
            {query.data.length === 0 && (
              <p className="dining-table-empty">{t('restaurant.noTables')}</p>
            )}
            <ul className="dining-table-list">
              {query.data.map((table, index) => {
                const isEditing =
                  draft.revision === table.revision &&
                  draft.code === table.code;
                const displayCode = formatTableCode(table.code, index + 1);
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
                            {displayCode}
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
                          aria-haspopup="dialog"
                          onClick={(event) => {
                            dialogTrigger.current = event.currentTarget;
                            setDraft(table);
                            setFormOpen(true);
                          }}
                        >
                          <Pencil size={14} aria-hidden="true" />
                          <span>{t('catalog.edit')}</span>
                        </Button>
                        <Button
                          className="button-secondary dining-table-btn"
                          disabled={pending || query.isFetching || !!error}
                          aria-label={t('restaurant.diningTableReplaceFor', {
                            code: displayCode,
                          })}
                          aria-haspopup="dialog"
                          onClick={(event) => {
                            if (locked.current) return;
                            dialogTrigger.current = event.currentTarget;
                            setQRTable(table);
                            void save(table, true);
                          }}
                        >
                          <QrCode size={14} aria-hidden="true" />
                          <span>
                            {t('restaurant.diningTableReplaceAction')}
                          </span>
                        </Button>
                        <Button
                          className="button-danger dining-table-btn"
                          disabled={pending || !!error}
                          aria-label={t('restaurant.diningTableDeleteFor', {
                            code: displayCode,
                          })}
                          onClick={() => void deleteTable(table)}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          <span>{t('restaurant.diningTableDelete')}</span>
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      )}
      <dialog
        ref={dialogRef}
        className="dining-table-dialog"
        aria-labelledby={dialogTitleID}
        onCancel={(event) => {
          event.preventDefault();
          if (!locked.current) closeDialog();
        }}
      >
        {dialogOpen && (
          <>
            {requiresMFA && <MFARequiredState newTab />}
            {Boolean(error) && (
              <div className="dining-tables-feedback">
                <p className="settings-toast settings-toast-error" role="alert">
                  {t('restaurant.diningTableSaveUnconfirmed')}
                </p>
                <Button
                  className="button-secondary"
                  disabled={query.isFetching}
                  onClick={() => void reload()}
                >
                  {t('restaurant.availabilityReload')}
                </Button>
              </div>
            )}
            {formOpen && tableForm}
            {qrTable && (
              <div className="dining-table-qr-content">
                <h2 className="settings-card-title" id={dialogTitleID}>
                  {t('restaurant.tableQRImage', { code: qrCode })}
                </h2>
                {pending && <Loading />}
                {qrCard && !pending && (
                  <>
                    {localOnly && (
                      <p className="table-qr-local-banner" role="status">
                        <Info size={16} aria-hidden="true" />
                        <span>{t('restaurant.tableQRLocalOnly')}</span>
                      </p>
                    )}
                    <img
                      className="dining-table-qr-image"
                      src={qrCard.image}
                      alt={t('restaurant.tableQRImage', { code: qrCode })}
                    />
                  </>
                )}
                {!pending && !error && !qrCard && (
                  <p role="alert">
                    {t('restaurant.diningTableSaveUnconfirmed')}
                  </p>
                )}
                <div className="dining-table-actions dining-table-form-actions">
                  <Button
                    className="button-secondary"
                    disabled={pending}
                    onClick={closeDialog}
                  >
                    {t('restaurant.tableQRClose')}
                  </Button>
                  {qrCard && !pending && (
                    <Button
                      onClick={() => void handleDownload(qrCard)}
                      disabled={downloadingID === qrCard.id}
                      aria-label={t('restaurant.tableQRDownloadFor', {
                        code: qrCode,
                      })}
                    >
                      <Download size={14} aria-hidden="true" />
                      <span>{t('restaurant.tableQRDownload')}</span>
                    </Button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </dialog>
    </div>
  );
}
