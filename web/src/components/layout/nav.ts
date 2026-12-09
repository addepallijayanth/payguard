import {
  Activity,
  BrainCircuit,
  FlaskConical,
  Inbox,
  Landmark,
  LayoutDashboard,
  MailWarning,
  ReceiptText,
  Send,
  ServerCog,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import type { Role } from '@/auth/roles';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Match only the exact path (for index-like routes). */
  end?: boolean;
  /** Show the open-case counter. */
  badge?: 'openCases';
}

export interface NavSection {
  id: string;
  label: string;
  roles: Role[];
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'customer',
    label: 'Banking',
    roles: ['CUSTOMER'],
    items: [
      { to: '/app', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/app/send', label: 'Send money', icon: Send },
      { to: '/app/payments', label: 'Payments', icon: ReceiptText },
    ],
  },
  {
    id: 'analyst',
    label: 'Fraud operations',
    roles: ['ANALYST', 'ADMIN'],
    items: [
      { to: '/analyst/live', label: 'Live monitor', icon: Activity },
      { to: '/analyst/cases', label: 'Case queue', icon: Inbox, badge: 'openCases' },
      { to: '/analyst/accounts', label: 'Accounts', icon: Landmark },
    ],
  },
  {
    id: 'admin',
    label: 'Platform',
    roles: ['ADMIN'],
    items: [
      { to: '/admin/system', label: 'System health', icon: ServerCog },
      { to: '/admin/dlt', label: 'Dead letters', icon: MailWarning },
      { to: '/admin/rules', label: 'Fraud rules', icon: ShieldCheck },
      { to: '/admin/model', label: 'Model insights', icon: BrainCircuit },
      { to: '/admin/playground', label: 'Scoring playground', icon: FlaskConical },
    ],
  },
];
