export const ROLES = ['CUSTOMER', 'ANALYST', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

/** Landing page per role: admins land on platform health, analysts on the live monitor. */
export function homePathFor(roles: readonly Role[]): string {
  if (roles.includes('ADMIN')) return '/admin/system';
  if (roles.includes('ANALYST')) return '/analyst/live';
  if (roles.includes('CUSTOMER')) return '/app';
  return '/forbidden';
}

export const ROLE_LABELS: Record<Role, string> = {
  CUSTOMER: 'Customer',
  ANALYST: 'Fraud analyst',
  ADMIN: 'Administrator',
};
