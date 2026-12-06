import { useLanguage } from '../../app/language';
import { errorMessage } from '../../i18n';
import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ErrorState, Loading } from '../../components/ui/primitives';

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="catalog-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Table({
  headers,
  children,
}: {
  headers: string[];
  children: ReactNode;
}) {
  return (
    <div
      className="catalog-table-wrap"
      tabIndex={0}
      role="region"
      aria-label={headers.join(' / ')}
    >
      <table className="catalog-table">
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header}>{header}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function QueryState({
  query,
}: {
  query: Pick<UseQueryResult<unknown>, 'isPending' | 'error' | 'refetch'>;
}) {
  const { language } = useLanguage();
  if (query.isPending) return <Loading />;
  if (query.error)
    return (
      <ErrorState
        message={errorMessage(language, query.error)}
        retry={() => {
          void query.refetch();
        }}
      />
    );
  return null;
}

export function CommandState({
  command,
}: {
  command: { error: unknown; isSuccess: boolean; uncertain: boolean };
}) {
  const { t, language } = useLanguage();
  return (
    <>
      {command.error ? (
        <ErrorState message={errorMessage(language, command.error)} />
      ) : null}
      {command.uncertain ? (
        <p role="status">{t('restaurant.uncertainSave')}</p>
      ) : null}
      {command.isSuccess ? <p role="status">{t('restaurant.saved')}</p> : null}
    </>
  );
}
