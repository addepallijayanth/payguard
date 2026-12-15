import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Globe, Landmark, Smartphone } from 'lucide-react';
import type { AccountNetwork, NetworkNode } from '@/api/types';
import { RiskBadge } from '@/components/shared/badges';
import { useAccountNumbers } from '@/hooks/queries';
import { maskAccountId } from '@/lib/format';
import { accountPath, cn, isUuid, type AccountLinkState } from '@/lib/utils';

interface PlacedNode {
  node: NetworkNode;
  x: number;
  y: number;
  depth: number;
}

const WIDTH = 560;
const HEIGHT = 380;
const MAX_NODES = 60;

/**
 * Deterministic radial layout: the account under review in the centre, its devices and IPs on
 * the first ring, accounts sharing them on the next ring. No physics engine or extra dependency.
 */
export function radialLayout(network: AccountNetwork): { nodes: PlacedNode[]; index: Map<string, PlacedNode> } {
  const byId = new Map<string, NetworkNode>();
  for (const node of network.nodes.slice(0, MAX_NODES)) byId.set(node.id, node);
  if (!byId.has(network.accountId)) {
    byId.set(network.accountId, { id: network.accountId, type: 'ACCOUNT', label: 'This account', risk: null });
  }

  const adjacency = new Map<string, string[]>();
  for (const edge of network.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    adjacency.set(edge.source, [...(adjacency.get(edge.source) ?? []), edge.target]);
    adjacency.set(edge.target, [...(adjacency.get(edge.target) ?? []), edge.source]);
  }

  const depth = new Map<string, number>([[network.accountId, 0]]);
  const parent = new Map<string, string>();
  const queue: string[] = [network.accountId];
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head];
    const d = depth.get(id) ?? 0;
    for (const next of adjacency.get(id) ?? []) {
      if (depth.has(next)) continue;
      depth.set(next, d + 1);
      parent.set(next, id);
      queue.push(next);
    }
  }
  const reachableMax = Math.max(0, ...depth.values());
  for (const id of byId.keys()) if (!depth.has(id)) depth.set(id, reachableMax + 1);

  const levels = new Map<number, string[]>();
  for (const [id, d] of depth) levels.set(d, [...(levels.get(d) ?? []), id]);
  const maxDepth = Math.max(1, ...levels.keys());
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const ring = (Math.min(WIDTH, HEIGHT) / 2 - 36) / maxDepth;

  const angle = new Map<string, number>([[network.accountId, 0]]);
  const placed: PlacedNode[] = [];
  const index = new Map<string, PlacedNode>();
  for (let d = 0; d <= maxDepth; d++) {
    const ids = [...(levels.get(d) ?? [])];
    ids.sort((a, b) => (angle.get(parent.get(a) ?? '') ?? 0) - (angle.get(parent.get(b) ?? '') ?? 0));
    ids.forEach((id, i) => {
      const a = d === 0 ? 0 : (2 * Math.PI * i) / ids.length - Math.PI / 2 + (d % 2 === 0 ? Math.PI / ids.length : 0);
      angle.set(id, a);
      const r = d * ring;
      const node = byId.get(id);
      if (!node) return;
      const p: PlacedNode = { node, depth: d, x: cx + r * Math.cos(a) * (WIDTH / HEIGHT) * 0.85, y: cy + r * Math.sin(a) };
      placed.push(p);
      index.set(id, p);
    });
  }
  return { nodes: placed, index };
}

function riskFill(risk: number | null): string {
  if (risk === null || risk === undefined) return 'fill-slate-400 dark:fill-slate-500';
  if (risk >= 0.8) return 'fill-rose-500';
  if (risk >= 0.3) return 'fill-amber-500';
  return 'fill-emerald-500';
}

function truncate(text: string, max = 16): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Node ids from fraud-service: the raw accountId for accounts, "device:<id>" for devices and
 * "ip:<addr>" for IPs. Accounts show their account number (PG-000-01-IN) rather than the internal id;
 * other nodes use the label when present, otherwise the id without its prefix.
 */
function nodeLabel(node: NetworkNode, accountNumbers: ReadonlyMap<string, string>): string {
  if (node.type === 'ACCOUNT') return accountNumbers.get(node.id) ?? maskAccountId(node.id);
  if (node.label) return node.label;
  return node.id.replace(/^(device|ip):/i, '');
}

export function NetworkGraph({ network }: { network: AccountNetwork }) {
  const navigate = useNavigate();
  const [hovered, setHovered] = useState<string | null>(null);
  const { nodes, index } = useMemo(() => radialLayout(network), [network]);
  const linked = nodes.filter((p) => p.node.type === 'ACCOUNT' && p.node.id !== network.accountId);
  const accountNumbers = useAccountNumbers(nodes.filter((p) => p.node.type === 'ACCOUNT').map((p) => p.node.id));
  const label = (node: NetworkNode) => nodeLabel(node, accountNumbers);
  const openAccount = (id: string) => {
    const state: AccountLinkState = { accountId: id };
    navigate(accountPath({ id, accountNumber: accountNumbers.get(id) }), { state });
  };

  const highlighted = useMemo(() => {
    if (!hovered) return null;
    const set = new Set([hovered]);
    for (const e of network.edges) {
      if (e.source === hovered) set.add(e.target);
      if (e.target === hovered) set.add(e.source);
    }
    return set;
  }, [hovered, network.edges]);

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-lg border bg-[radial-gradient(circle_at_center,var(--accent)_0%,transparent_70%)]">
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="h-auto w-full"
          role="img"
          aria-label={`Network of ${network.linkedAccountCount} linked accounts sharing devices or IP addresses with this account`}
        >
          {network.edges.map((edge, i) => {
            const a = index.get(edge.source);
            const b = index.get(edge.target);
            if (!a || !b) return null;
            const active = highlighted ? highlighted.has(edge.source) && highlighted.has(edge.target) : false;
            return (
              <line
                key={`${edge.source}-${edge.target}-${i}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                className={cn('transition-opacity', active ? 'stroke-primary' : 'stroke-muted-foreground/35', highlighted && !active && 'opacity-30')}
                strokeWidth={active ? 2 : 1.25}
                strokeDasharray={edge.type === 'USED_IP' ? '4 3' : undefined}
              />
            );
          })}
          {nodes.map(({ node, x, y }) => {
            const center = node.id === network.accountId;
            const dim = highlighted ? !highlighted.has(node.id) : false;
            const clickable = node.type === 'ACCOUNT' && !center && isUuid(node.id);
            const size = center ? 22 : node.type === 'ACCOUNT' ? 15 : 12;
            return (
              <g
                key={node.id}
                transform={`translate(${x} ${y})`}
                className={cn('transition-opacity', dim && 'opacity-30', clickable && 'cursor-pointer')}
                onMouseEnter={() => setHovered(node.id)}
                onMouseLeave={() => setHovered(null)}
                onClick={clickable ? () => openAccount(node.id) : undefined}
              >
                <title>
                  {`${node.type}: ${label(node)}${node.risk !== null && node.risk !== undefined ? ` (risk ${node.risk.toFixed(2)})` : ''}`}
                </title>
                {node.type === 'ACCOUNT' ? (
                  <>
                    {center ? <circle r={size + 6} className="fill-primary/15" /> : null}
                    <circle r={size} className={cn(riskFill(node.risk), 'stroke-card')} strokeWidth={2} />
                    <Landmark x={-7} y={-7} width={14} height={14} className="text-white" />
                  </>
                ) : node.type === 'DEVICE' ? (
                  <>
                    <rect x={-size} y={-size} width={size * 2} height={size * 2} rx={6} className="fill-sky-500 stroke-card" strokeWidth={2} />
                    <Smartphone x={-6} y={-6} width={12} height={12} className="text-white" />
                  </>
                ) : (
                  <>
                    <rect
                      x={-size}
                      y={-size}
                      width={size * 2}
                      height={size * 2}
                      rx={3}
                      transform="rotate(45)"
                      className="fill-violet-500 stroke-card"
                      strokeWidth={2}
                    />
                    <Globe x={-6} y={-6} width={12} height={12} className="text-white" />
                  </>
                )}
                <text y={size + 14} textAnchor="middle" className={cn('fill-foreground text-[10px]', center && 'font-semibold')}>
                  {center ? 'Under review' : truncate(label(node))}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-emerald-500" aria-hidden="true" /> Account (colour = risk)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-sky-500" aria-hidden="true" /> Device
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rotate-45 rounded-[2px] bg-violet-500" aria-hidden="true" /> IP address
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-px w-4 border-t border-dashed border-muted-foreground" aria-hidden="true" /> shared IP
        </span>
      </div>

      {linked.length > 0 ? (
        <ul className="divide-y rounded-lg border" aria-label="Linked accounts">
          {linked.map(({ node }) => (
            <li key={node.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <button
                type="button"
                className="min-w-0 truncate text-left font-medium text-primary hover:underline disabled:text-foreground disabled:no-underline"
                disabled={!isUuid(node.id)}
                onClick={() => openAccount(node.id)}
              >
                {label(node)}
              </button>
              <RiskBadge score={node.risk} compact />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
