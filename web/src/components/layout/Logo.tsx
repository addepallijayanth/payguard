import { cn } from '@/lib/utils';

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={cn('size-8', className)} aria-hidden="true">
      <defs>
        <linearGradient id="pg-logo" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#818cf8" />
          <stop offset="1" stopColor="#4338ca" />
        </linearGradient>
      </defs>
      <path d="M32 4 9 12.5v17.8C9 45.2 18.7 56.4 32 60c13.3-3.6 23-14.8 23-29.7V12.5L32 4Z" fill="url(#pg-logo)" />
      <path d="m22.5 32.5 6.5 6.5 13-14" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark className="size-8 shrink-0" />
      {collapsed ? null : (
        <span className="flex flex-col leading-none">
          <span className="text-[15px] font-semibold tracking-tight">PayGuard</span>
          <span className="mt-0.5 text-[10px] font-medium tracking-wider text-muted-foreground uppercase">
            Payments · Fraud defence
          </span>
        </span>
      )}
    </span>
  );
}
