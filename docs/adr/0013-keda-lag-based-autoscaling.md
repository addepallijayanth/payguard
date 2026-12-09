# ADR-0013: Autoscale Kafka consumers on consumer-group lag with KEDA

- **Status:** Accepted

## Context
The latency-critical consumers are `fraud-service` (group `fraud-service` on `payguard.risk.commands`: a payment goes
to review if it is not scored within 5 s) and `account-service` (group `account-service` on
`payguard.account.commands`: holds and settlements). A CPU-based HorizontalPodAutoscaler reacts to the wrong signal:
an I/O-bound consumer can fall minutes behind at 30% CPU, and a busy-but-keeping-up consumer can run hot without any
backlog. The real measure of "behind" is consumer-group lag.

## Decision
Use **KEDA** (2.21.1, CNCF graduated) `ScaledObject`s with the Kafka scaler:

| Deployment | Group / topic | Target lag per replica | Replicas |
|---|---|---|---|
| fraud-service | `fraud-service` / `payguard.risk.commands` | 50 | 1-6 |
| account-service | `account-service` / `payguard.account.commands` | 100 | 1-3 |

* `minReplicaCount: 1`, never 0: a cold start would blow the 5 s risk deadline.
* `maxReplicaCount` bounded by partitions (6) and `allowIdleConsumers: false`: consumers beyond the partition count
  would idle. account-service stops at 3 because each pod already runs 3 listener threads.
* HPA behaviour: scale up 2 pods per 30 s with no stabilisation; scale down 1 pod per minute after a 120 s window, to
  avoid flapping and repeated consumer-group rebalances.
* The scaler's Sarama protocol `version` is set to 3.6.0: its default (1.0.0) predates the request versions Kafka 4.x
  still accepts (KIP-896).
* KEDA creates and owns the HPA, so the chart omits `spec.replicas` for scaled Deployments and Argo CD ignores the
  field. Pausing is a supported operation (`autoscaling.keda.sh/paused-replicas`), used by the chaos experiment.

## Alternatives considered
* **CPU/memory HPA**: wrong signal for queue consumers (see Context). The chart keeps an optional HPA for services
  that are not KEDA-scaled.
* **Prometheus Adapter + HPA on `kafka_consumergroup_lag`**: works, but needs Prometheus in the scaling path and a
  custom metrics API configuration; KEDA reads lag directly from the brokers and also covers scale-to-zero cases.
* **Over-provisioning**: simple and expensive; wastes laptop memory.

## Consequences
* Capacity follows the backlog: a burst (e.g. `k6 run perf/k6/payment-load.js`) adds fraud-service pods within about
  30 s and removes them a few minutes after the lag is gone; visible with `kubectl get hpa -w` and on the Platform
  dashboard's lag panels.
* KEDA needs network access to the brokers (a NetworkPolicy allows the `keda` namespace on 9092).
* Partition count becomes a scaling ceiling: raising it is a deliberate, ordered change (per-key ordering moves).
