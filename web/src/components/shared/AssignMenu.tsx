import { Check, ChevronDown, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
/** Staff who can work fraud cases (Keycloak usernames are lower case), in menu order. */
const CASE_ANALYSTS: readonly { username: string; name: string }[] = [
  { username: 'jayanth-a', name: 'Jayanth A' },
  { username: 'priyanka-s', name: 'Priyanka S' },
  { username: 'deepika-p', name: 'Deepika P' },
];

interface AssignMenuProps {
  /** Username of the signed-in analyst; listed first as "me". */
  currentUser: string;
  /** Who the case is assigned to now, if anyone. */
  assignedTo: string | null | undefined;
  onAssign: (username: string) => void;
  loading?: boolean;
  size?: 'sm' | 'default';
}

/** "Assign" button with a menu of analysts: take the case yourself or hand it to a colleague. */
export function AssignMenu({ currentUser, assignedTo, onAssign, loading, size = 'default' }: AssignMenuProps) {
  const me = currentUser.toLowerCase();
  const others = CASE_ANALYSTS.filter((a) => a.username !== me);
  const current = assignedTo?.toLowerCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size={size} loading={loading} onClick={(event) => event.stopPropagation()}>
          <UserCheck aria-hidden="true" />
          {current ? 'Reassign' : 'Assign'}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52" onClick={(event) => event.stopPropagation()}>
        <DropdownMenuLabel>Assign to</DropdownMenuLabel>
        <DropdownMenuItem disabled={current === me} onSelect={() => onAssign(me)}>
          Me (@{me})
          {current === me ? <Check className="ml-auto" aria-hidden="true" /> : null}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {others.map((analyst) => (
          <DropdownMenuItem key={analyst.username} disabled={current === analyst.username} onSelect={() => onAssign(analyst.username)}>
            {analyst.name} <span className="text-xs text-muted-foreground">@{analyst.username}</span>
            {current === analyst.username ? <Check className="ml-auto" aria-hidden="true" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
