from app.features.engine import FeatureEngine
from app.network import MAX_NODES, build_network
from factories import ALICE_INR, BOB_INR, CAROL_INR, CUST01_INR, make_attempt


async def test_links_accounts_through_shared_devices_and_ips(memory_engine: FeatureEngine) -> None:
    await memory_engine.record_attempt(make_attempt(from_account_id=ALICE_INR, device_id="d1", ip_address="1.1.1.1"), 0.2)
    await memory_engine.record_attempt(make_attempt(from_account_id=BOB_INR, device_id="d1", ip_address="2.2.2.2"), 0.9)
    await memory_engine.record_attempt(make_attempt(from_account_id=CAROL_INR, device_id="d2", ip_address="2.2.2.2"))
    # Second hop from BOB via IP 2.2.2.2 -> CAROL; CUST01 is three hops away via d3 and is excluded.
    await memory_engine.record_attempt(make_attempt(from_account_id=CAROL_INR, device_id="d3", ip_address=None))
    await memory_engine.record_attempt(make_attempt(from_account_id=CUST01_INR, device_id="d3", ip_address=None))

    graph = await build_network(memory_engine.store, ALICE_INR)

    accounts = {node.id for node in graph.nodes if node.type == "ACCOUNT"}
    assert accounts == {ALICE_INR, BOB_INR, CAROL_INR}
    assert graph.linked_account_count == 2
    nodes = {node.id: node for node in graph.nodes}
    assert nodes["device:d1"].type == "DEVICE"
    assert nodes["device:d1"].risk == 0.25  # shared by two accounts
    assert nodes[BOB_INR].risk == 0.9
    assert nodes[ALICE_INR].risk == 0.2
    edges = {(edge.source, edge.target, edge.type) for edge in graph.edges}
    assert (ALICE_INR, "device:d1", "USED_DEVICE") in edges
    assert (BOB_INR, "ip:2.2.2.2", "USED_IP") in edges
    assert (CAROL_INR, "ip:2.2.2.2", "USED_IP") in edges
    assert CUST01_INR not in nodes


async def test_unknown_account_returns_only_the_root(memory_engine: FeatureEngine) -> None:
    graph = await build_network(memory_engine.store, "a9999999-0000-4000-8000-000000000000")
    assert graph.linked_account_count == 0
    assert [node.type for node in graph.nodes] == ["ACCOUNT"]
    assert graph.edges == []


async def test_graph_size_is_capped(memory_engine: FeatureEngine) -> None:
    for index in range(80):
        account = f"c0000000-0000-4000-8000-{index:012d}"
        await memory_engine.record_attempt(make_attempt(from_account_id=account, device_id=f"dev-{index % 3}"))
    graph = await build_network(memory_engine.store, "c0000000-0000-4000-8000-000000000000")
    assert len(graph.nodes) <= MAX_NODES
