import { Link } from 'react-router';
import { ShieldX } from 'lucide-react';
import { ROLE_LABELS, type Role } from '@/auth/roles';
import { useAuth } from '@/auth/useAuth';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export default function ForbiddenPage({ requiredRoles }: { requiredRoles?: Role[] }) {
  useDocumentTitle('Access denied');
  const { user, homePath, logout } = useAuth();
  const hasHome = homePath !== '/forbidden';

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Card className="w-full max-w-lg items-center gap-4 p-8 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-rose-50 text-rose-600 ring-8 ring-rose-50/60 dark:bg-rose-400/10 dark:text-rose-300 dark:ring-rose-400/5">
          <ShieldX className="size-6" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-semibold tracking-tight">You don&apos;t have access to this area</h1>
          <p className="text-sm text-muted-foreground">
            {requiredRoles && requiredRoles.length > 0
              ? `This page needs the ${requiredRoles.map((r) => ROLE_LABELS[r]).join(' or ')} role.`
              : 'Your account is not allowed to open this page.'}{' '}
            You are signed in as <span className="font-medium text-foreground">@{user.username}</span>
            {user.roles.length > 0 ? ` (${user.roles.map((r) => ROLE_LABELS[r]).join(', ')})` : ' without a PayGuard role'}.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {hasHome ? (
            <Button asChild>
              <Link to={homePath}>Go to my workspace</Link>
            </Button>
          ) : null}
          <Button variant="outline" onClick={logout}>
            Sign in as someone else
          </Button>
        </div>
      </Card>
    </div>
  );
}
