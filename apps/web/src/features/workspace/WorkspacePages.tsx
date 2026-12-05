import { useLanguage } from '../../app/language';
import { Navigate, useLocation } from 'react-router-dom';
import {
  useOrganization,
  OrganizationProvider,
} from '../../app/OrganizationProvider';
import { isManagementRole, workspaceHome } from '../../app/access';
import { paths } from '../../app/routes';
import { ErrorState, Loading } from '../../components/ui/primitives';
import { ManagementDashboard } from './ManagementDashboard';
import { WorkspaceAreaGate } from './WorkspaceRouting';
import { MFARequiredState } from '../organization/MFARequiredState';

export function OrganizationWorkspaceProvider() {
  const { pathname } = useLocation();
  return (
    <OrganizationProvider allowNewStoreWithoutMFA={pathname === paths.setup}>
      <WorkspaceAreaGate />
    </OrganizationProvider>
  );
}

export function WorkspaceEntryPage() {
  const { t, localize } = useLanguage();

  const tenant = useOrganization();
  if (tenant.loading)
    return <Loading>{t('workspace.selectingWorkspace')}</Loading>;
  if (tenant.errorCode === 'MFA_REQUIRED') return <MFARequiredState />;
  if (tenant.error)
    return (
      <ErrorState
        message={localize(tenant.error ?? '')}
        retry={() => void tenant.refresh()}
      />
    );
  if (!tenant.context)
    return (
      <Navigate
        to={tenant.storeMode === 'multi' ? paths.setup : paths.forbidden}
        replace
      />
    );
  return (
    <Navigate to={workspaceHome(tenant.context.membership.role)} replace />
  );
}

export function ManagementHomePage() {
  const { context } = useOrganization();
  if (!context) return null;
  if (!isManagementRole(context.membership.role))
    return <Navigate to={paths.forbidden} replace />;
  return <ManagementDashboard organization={context.organization} />;
}
