import { ExternalLink, LogOut, Menu, Monitor, Moon, Sun, UserRound } from 'lucide-react';
import { accountConsoleUrl } from '@/auth/keycloak';
import { ROLE_LABELS } from '@/auth/roles';
import { useAuth } from '@/auth/useAuth';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback } from '@/components/ui/misc';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { config } from '@/config';
import { useRealtime } from '@/realtime/hooks';
import type { ConnectionStatus } from '@/realtime/stompManager';
import { useTheme } from '@/theme/useTheme';
import type { Theme } from '@/theme/ThemeProvider';
import { cn } from '@/lib/utils';
import { LogoMark } from './Logo';

export function Topbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b bg-background/85 px-4 backdrop-blur-md supports-[backdrop-filter]:bg-background/70 sm:px-6 lg:px-8">
      <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={onOpenMobileNav} aria-label="Open navigation">
        <Menu aria-hidden="true" />
      </Button>
      <LogoMark className="size-7 lg:hidden" />
      <div className="flex-1" />
      <div className="flex items-center gap-1.5 sm:gap-2.5">
        <EnvironmentBadge />
        <ConnectionIndicator />
        <ThemeToggle />
        <UserMenu />
      </div>
    </header>
  );
}

function EnvironmentBadge() {
  const env = config.environment.toLowerCase();
  const tone = env.startsWith('prod') ? 'danger' : env.startsWith('stag') ? 'info' : 'warning';
  return (
    <Badge tone={tone} className="hidden font-mono text-[10px] tracking-wider uppercase sm:inline-flex" title="Deployment environment">
      {config.environment}
    </Badge>
  );
}

const STATUS_META: Record<ConnectionStatus, { label: string; dot: string; ping: boolean; help: string }> = {
  connected: {
    label: 'Live',
    dot: 'bg-emerald-500',
    ping: true,
    help: 'Real-time updates are streaming over STOMP/WebSocket.',
  },
  connecting: {
    label: 'Connecting',
    dot: 'bg-amber-500',
    ping: false,
    help: 'Opening the real-time channel…',
  },
  reconnecting: {
    label: 'Reconnecting',
    dot: 'bg-amber-500',
    ping: false,
    help: 'The real-time channel dropped. Retrying; pages fall back to polling meanwhile.',
  },
  offline: {
    label: 'Offline',
    dot: 'bg-rose-500',
    ping: false,
    help: 'No real-time channel. Pages fall back to polling.',
  },
};

function ConnectionIndicator() {
  const { status } = useRealtime();
  const meta = STATUS_META[status];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="status"
          aria-live="polite"
          tabIndex={0}
          className="inline-flex h-7 items-center gap-1.5 rounded-full border bg-card px-2.5 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <span className="relative flex size-2">
            {meta.ping ? <span className={cn('absolute inline-flex size-full animate-live-ping rounded-full opacity-70', meta.dot)} /> : null}
            <span className={cn('relative inline-flex size-2 rounded-full', meta.dot)} />
          </span>
          <span className="hidden sm:inline">{meta.label}</span>
          <span className="sr-only sm:hidden">Real-time status: {meta.label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{meta.help}</TooltipContent>
    </Tooltip>
  );
}

function ThemeToggle() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const Icon = theme === 'system' ? Monitor : resolvedTheme === 'dark' ? Moon : Sun;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Theme: ${theme}`}>
          <Icon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuLabel>Appearance</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(value as Theme)}>
          <DropdownMenuRadioItem value="light">
            <Sun aria-hidden="true" /> Light
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <Moon aria-hidden="true" /> Dark
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            <Monitor aria-hidden="true" /> System
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 rounded-full p-0.5 pr-0.5 transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none sm:pr-2.5"
          aria-label={`Account menu for ${user.name}`}
        >
          <Avatar className="size-7">
            <AvatarFallback className="text-[11px]">{user.initials}</AvatarFallback>
          </Avatar>
          <span className="hidden max-w-32 truncate text-sm font-medium sm:inline">{user.name}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <div className="flex items-center gap-3 px-2 py-2">
          <Avatar className="size-9">
            <AvatarFallback>{user.initials}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{user.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              @{user.username}
              {user.email ? ` · ${user.email}` : ''}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1 px-2 pb-2">
          {user.roles.length === 0 ? (
            <Badge tone="danger">No PayGuard role</Badge>
          ) : (
            user.roles.map((role) => (
              <Badge key={role} tone={role === 'ADMIN' ? 'danger' : role === 'ANALYST' ? 'primary' : 'success'}>
                {ROLE_LABELS[role]}
              </Badge>
            ))
          )}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={accountConsoleUrl()} target="_blank" rel="noreferrer noopener">
            <UserRound aria-hidden="true" />
            Manage account
            <ExternalLink className="ml-auto size-3.5" aria-hidden="true" />
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => logout()}>
          <LogOut aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
