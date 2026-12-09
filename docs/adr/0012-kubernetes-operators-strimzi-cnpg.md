# ADR-0012: Run Kafka and PostgreSQL with Kubernetes operators (Strimzi, CloudNativePG)

- **Status:** Accepted

## Context
PayGuard depends on two stateful systems: Kafka (the saga's backbone, ADR-0001) and PostgreSQL with pgvector (one
database per service, the ledger, the copilot's embeddings). On Kubernetes they can be run as hand-written
StatefulSets, as generic Helm charts, as managed cloud services, or by operators that encode the operational knowledge
(bootstrapping, rolling upgrades, failover, users and topics as resources). The solution must cost nothing locally and
translate to production.

## Decision
* **Kafka with Strimzi** (1.3.1, CNCF incubating): `Kafka` + `KafkaNodePool` resources in the `kafka.strimzi.io/v1`
  API, KRaft mode (no ZooKeeper). Locally one node is both controller and broker with a PVC; production would split
  controller and broker pools with three replicas each. The 14 topics (7 + `.DLT` twins, 6 partitions, retention)
  are `KafkaTopic` resources reconciled by the Topic Operator, so topic configuration is code. Strimzi 1.3.1 runs
  Kafka 4.3.x (4.1 is no longer supported); clients are protocol-compatible with the 4.1 broker used in Compose.
* **PostgreSQL with CloudNativePG** (operator 1.30, chart 0.29.2, CNCF sandbox): one `Cluster` using CNPG's
  "standard" PostgreSQL 17 image (includes pgvector; hstore and uuid-ossp are contrib). Database-per-service is
  declarative: a managed role per service with its password in a `kubernetes.io/basic-auth` Secret, a `Database`
  resource per service (the copilot's database declares the `vector`, `hstore` and `uuid-ossp` extensions, created by
  the operator as superuser), and `pg_hba` rules that confine each role to its own database. This replaces
  `infra/postgres/init.sql` on Kubernetes without duplicating it as imperative SQL.
* Operators are installed cluster-wide by `bootstrap.sh` before the chart, because the chart's custom resources need
  their CRDs.

## Alternatives considered
* **Bitnami-style Helm charts for Kafka/PostgreSQL**: install a StatefulSet but leave day-2 work (failover, upgrades,
  users, topics) to humans; Bitnami also moved most images behind a commercial catalogue in 2025.
* **Managed services** (Azure Event Hubs for Kafka, Azure Database for PostgreSQL): the production answer on a cloud
  budget, but not free and not runnable on kind; the chart can point at them by disabling `kafka`/`postgres`.
* **Plain StatefulSets**: maximum control, maximum maintenance; no declarative topics, users or failover.

## Consequences
* Infrastructure is declared like the applications (Git, reviews, Argo CD), and the same resources scale from one
  laptop node to a production topology by changing replicas and storage.
* CloudNativePG gives automated failover, rolling minor upgrades, PITR backups to object storage and a `-rw` Service
  that always points at the primary; services connect to `payguard-pg-rw:5432`.
* Readiness is observable (`kubectl wait kafka/... --for=condition=Ready`, `cluster.postgresql.cnpg.io`), which the
  bootstrap's two-phase install and Argo CD's sync waves rely on.
* Learning curve: operators add CRDs and controllers to understand. NetworkPolicies must allow the operators in
  (CNPG polls instances on port 8000; Strimzi generates policies for broker-internal ports).
