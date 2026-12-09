import { Navigate, Outlet } from 'react-router';
import ForbiddenPage from '@/pages/ForbiddenPage';
import type { Role } from './roles';
import { useAuth } from './useAuth';

/** Layout route guard: renders child routes only for users holding at least one of `anyOf`. */
export function RequireRole({ anyOf }: { anyOf: Role[] }) {
  const { hasAnyRole } = useAuth();
  if (!hasAnyRole(anyOf)) return <ForbiddenPage requiredRoles={anyOf} />;
  return <Outlet />;
}

/** "/" sends each user to their role's landing page. */
export function RootRedirect() {
  const { homePath } = useAuth();
  return <Navigate to={homePath} replace />;
}
