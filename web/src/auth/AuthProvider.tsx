import { createContext, useMemo, type ReactNode } from 'react';
import type { AuthUser } from './keycloak';
import { homePathFor, type Role } from './roles';

export interface AuthContextValue {
  user: AuthUser;
  hasRole: (role: Role) => boolean;
  hasAnyRole: (roles: readonly Role[]) => boolean;
  homePath: string;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  user: AuthUser;
  onLogout: () => void;
  children: ReactNode;
}

export function AuthProvider({ user, onLogout, children }: AuthProviderProps) {
  const value = useMemo<AuthContextValue>(() => {
    const roleSet = new Set<Role>(user.roles);
    return {
      user,
      hasRole: (role) => roleSet.has(role),
      hasAnyRole: (roles) => roles.some((role) => roleSet.has(role)),
      homePath: homePathFor(user.roles),
      logout: onLogout,
    };
  }, [user, onLogout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
