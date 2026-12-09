import { NavLink } from 'react-router';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useAuth } from '@/auth/useAuth';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { config } from '@/config';
import { useCaseStats } from '@/hooks/queries';
import { cn } from '@/lib/utils';
import { Logo } from './Logo';
import { NAV_SECTIONS, type NavItem } from './nav';

interface SidebarProps {
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  /** Rendered inside the mobile sheet: always expanded, no collapse control. */
  mobile?: boolean;
  onNavigate?: () => void;
}

export function Sidebar({ collapsed = false, onToggleCollapsed, mobile = false, onNavigate }: SidebarProps) {
  const { hasAnyRole } = useAuth();
  const isAnalyst = hasAnyRole(['ANALYST', 'ADMIN']);
  const caseStats = useCaseStats(30_000, isAnalyst);
  const openCases = (caseStats.data?.open ?? 0) + (caseStats.data?.inProgress ?? 0);
  const sections = NAV_SECTIONS.filter((section) => hasAnyRole(section.roles));
  const isCollapsed = collapsed && !mobile;

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className={cn('flex h-14 shrink-0 items-center border-b border-sidebar-border', isCollapsed ? 'justify-center px-2' : 'px-4')}>
        <Logo collapsed={isCollapsed} />
      </div>

      <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-4">
        {sections.map((section) => (
          <div key={section.id} className="mb-5 last:mb-0">
            {isCollapsed ? (
              <div className="mx-auto mb-2 h-px w-6 bg-sidebar-border" aria-hidden="true" />
            ) : (
              <p className="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{section.label}</p>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => (
                <li key={item.to}>
                  <SidebarLink
                    item={item}
                    collapsed={isCollapsed}
                    badge={item.badge === 'openCases' && openCases > 0 ? openCases : undefined}
                    onNavigate={onNavigate}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className={cn('shrink-0 border-t border-sidebar-border p-3', isCollapsed && 'flex justify-center')}>
        {mobile ? (
          <p className="px-2 text-[11px] text-muted-foreground">Environment: {config.environment}</p>
        ) : (
          <SimpleTooltip content={isCollapsed ? 'Expand sidebar' : undefined} side="right">
            <button
              type="button"
              onClick={onToggleCollapsed}
              className={cn(
                'flex items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
                !isCollapsed && 'w-full',
              )}
              aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!isCollapsed}
            >
              {isCollapsed ? <PanelLeftOpen className="size-4" aria-hidden="true" /> : <PanelLeftClose className="size-4" aria-hidden="true" />}
              {isCollapsed ? null : 'Collapse'}
            </button>
          </SimpleTooltip>
        )}
      </div>
    </div>
  );
}

function SidebarLink({
  item,
  collapsed,
  badge,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  badge?: number;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const link = (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'group relative flex items-center gap-3 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
          'focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
          collapsed && 'justify-center px-0',
          isActive
            ? 'bg-sidebar-accent text-sidebar-accent-foreground'
            : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground',
        )
      }
      aria-label={collapsed ? item.label : undefined}
    >
      {({ isActive }) => (
        <>
          {isActive ? <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-primary" aria-hidden="true" /> : null}
          <Icon className={cn('size-4 shrink-0', isActive ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground')} aria-hidden="true" />
          {collapsed ? null : <span className="truncate">{item.label}</span>}
          {badge !== undefined ? (
            collapsed ? (
              <span className="absolute top-1 right-1 size-2 rounded-full bg-amber-500" aria-hidden="true" />
            ) : (
              <span
                className="ml-auto rounded-full bg-amber-100 px-1.5 py-px text-[11px] font-semibold text-amber-800 tabular-nums dark:bg-amber-400/15 dark:text-amber-300"
                aria-label={`${badge} open cases`}
              >
                {badge > 99 ? '99+' : badge}
              </span>
            )
          ) : null}
        </>
      )}
    </NavLink>
  );
  return collapsed ? (
    <SimpleTooltip content={item.label} side="right">
      {link}
    </SimpleTooltip>
  ) : (
    link
  );
}
