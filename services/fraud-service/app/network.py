"""Account link analysis: accounts connected through shared devices and IP addresses."""

from typing import Final, Literal

from app.features.store import FeatureStore
from app.schemas import NetworkEdge, NetworkGraph, NetworkNode

MAX_ACCOUNT_HOPS: Final = 2
MAX_NODES: Final = 50
MAX_NEIGHBOURS: Final = 25  # caps "super nodes" such as carrier-grade NAT IPs

SharedKind = Literal["DEVICE", "IP"]


def _account_label(account_id: str) -> str:
    return f"{account_id[:8]}…{account_id[-4:]}" if len(account_id) > 16 else account_id


def _shared_risk(account_count: int) -> float:
    """0 for a device/IP used by one account, rising to 1.0 at five or more accounts."""
    return round(min(1.0, max(0, account_count - 1) / 4), 4)


class _GraphBuilder:
    def __init__(self) -> None:
        self.nodes: dict[str, NetworkNode] = {}
        self.edges: dict[tuple[str, str], NetworkEdge] = {}

    @property
    def full(self) -> bool:
        return len(self.nodes) >= MAX_NODES

    def add_node(self, node_id: str, kind: Literal["ACCOUNT", "DEVICE", "IP"], label: str, risk: float) -> bool:
        if node_id in self.nodes:
            return True
        if self.full:
            return False
        self.nodes[node_id] = NetworkNode(id=node_id, type=kind, label=label, risk=risk)
        return True

    def add_edge(self, account_id: str, shared_id: str, kind: SharedKind) -> None:
        edge_type = "USED_DEVICE" if kind == "DEVICE" else "USED_IP"
        self.edges.setdefault((account_id, shared_id), NetworkEdge(source=account_id, target=shared_id, type=edge_type))


async def build_network(store: FeatureStore, account_id: str) -> NetworkGraph:
    """Breadth-first expansion up to two account hops and ~50 nodes."""
    graph = _GraphBuilder()
    graph.add_node(account_id, "ACCOUNT", _account_label(account_id), 0.0)
    visited_accounts = {account_id}
    expanded_shared: set[str] = set()
    frontier = [account_id]

    for _ in range(MAX_ACCOUNT_HOPS):
        next_frontier: list[str] = []
        for account in frontier:
            devices = sorted(await store.devices_of(account))[:MAX_NEIGHBOURS]
            ips = sorted(await store.ips_of(account))[:MAX_NEIGHBOURS]
            shared: list[tuple[SharedKind, str]] = [("DEVICE", d) for d in devices] + [("IP", ip) for ip in ips]
            for kind, value in shared:
                linked = await (store.accounts_on_device(value) if kind == "DEVICE" else store.accounts_on_ip(value))
                shared_id = f"{kind.lower()}:{value}"
                if not graph.add_node(shared_id, kind, value, _shared_risk(len(linked))):
                    break
                graph.add_edge(account, shared_id, kind)
                if shared_id in expanded_shared:
                    continue
                expanded_shared.add(shared_id)
                for other in sorted(linked)[:MAX_NEIGHBOURS]:
                    if other == account:
                        continue
                    if not graph.add_node(other, "ACCOUNT", _account_label(other), 0.0):
                        break
                    graph.add_edge(other, shared_id, kind)
                    if other not in visited_accounts:
                        visited_accounts.add(other)
                        next_frontier.append(other)
        frontier = next_frontier
        if not frontier or graph.full:
            break

    account_ids = [node.id for node in graph.nodes.values() if node.type == "ACCOUNT"]
    scores = await store.last_scores(account_ids)
    nodes = [
        node.model_copy(update={"risk": round(scores.get(node.id, 0.0), 4)}) if node.type == "ACCOUNT" else node
        for node in graph.nodes.values()
    ]
    return NetworkGraph(
        account_id=account_id,
        linked_account_count=len(account_ids) - 1,
        nodes=nodes,
        edges=list(graph.edges.values()),
    )
