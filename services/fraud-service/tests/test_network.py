from app.features.engine import FeatureEngine
from app.network import MAX_NODES, build_network
from factories import AJIT_INR, JYESTA_INR, ROHAN_INR, SANIDHYA_INR, make_attempt


async def test_links_accounts_through_shared_devices_and_ips(memory_engine: FeatureEngine) -> None:
    await memory_engine.record_attempt(make_attempt(from_account_id=SANIDHYA_INR, device_id="d1", ip_address="1.1.1.1"), 0.2)
    await memory_engine.record_attempt(make_attempt(from_account_id=AJIT_INR, device_id="d1", ip_address="2.2.2.2"), 0.9)
    await memory_engine.record_attempt(make_attempt(from_account_id=JYESTA_INR, device_id="d2", ip_address="2.2.2.2"))
    # Second hop from AJIT via IP 2.2.2.2 -> JYESTA; ROHAN is three hops away via d3 and is excluded.
    await memory_engine.record_attempt(make_attempt(from_account_id=JYESTA_INR, device_id="d3", ip_address=None))
    await memory_engine.record_attempt(make_attempt(from_account_id=ROHAN_INR, device_id="d3", ip_address=None))

    graph = await build_network(memory_engine.store, SANIDHYA_INR)

    accounts = {node.id for node in graph.nodes if node.type == "ACCOUNT"}
    assert accounts == {SANIDHYA_INR, AJIT_INR, JYESTA_INR}
    assert graph.linked_account_count == 2
    nodes = {node.id: node for node in graph.nodes}
    assert nodes["device:d1"].type == "DEVICE"
    assert nodes["device:d1"].risk == 0.25  # shared by two accounts
    assert nodes[AJIT_INR].risk == 0.9
    assert nodes[SANIDHYA_INR].risk == 0.2
    edges = {(edge.source, edge.target, edge.type) for edge in graph.edges}
    assert (SANIDHYA_INR, "device:d1", "USED_DEVICE") in edges
    assert (AJIT_INR, "ip:2.2.2.2", "USED_IP") in edges
    assert (JYESTA_INR, "ip:2.2.2.2", "USED_IP") in edges
    assert ROHAN_INR not in nodes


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
