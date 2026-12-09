# ADR-0011: GitOps with Argo CD

- **Status:** Accepted

## Context
Deploying with `helm upgrade` from a laptop or a CI job works, but the cluster's real state then depends on who ran
what, when, with which values. Drift (a manual `kubectl edit`, a hot-fixed image) is invisible, and rollback means
remembering the previous command. A payments platform needs an auditable, reproducible deployment history.

## Decision
Use **GitOps with Argo CD** (chart 10.20.6, Argo CD v3.6) as the deployment model for shared environments:

* The desired state is the PayGuard Helm chart plus an environment values file in Git (`deploy/helm/payguard`,
  `values-kind.yaml` / `values-aks.yaml`). An Argo CD `Application` (`deploy/argocd/application.yaml`) renders and
  applies it.
* `syncPolicy.automated` with `prune` and `selfHeal`: what is not in Git is removed, manual drift is reverted.
* **Sync waves** in the chart (`argocd.argoproj.io/sync-wave`) order the rollout: secrets, config and NetworkPolicies
  (-3); Kafka, PostgreSQL, Keycloak, Valkey (-2); topics, databases, Gateway (-1); services (0); autoscalers, routes,
  monitors (1). Argo CD's built-in health checks for Strimzi and CloudNativePG resources make each wave wait for real
  readiness, the GitOps equivalent of `bootstrap.sh`'s two-phase install.
* `ignoreDifferences` on Deployment `spec.replicas` (with `RespectIgnoreDifferences`), because KEDA owns replica counts.
* `ServerSideApply=true` for large custom resources and shared field ownership with operators.
* Images are promoted by changing `global.image.tag` in Git (a PR, optionally opened by Argo CD Image Updater);
  rollback is `git revert`.
* The laptop keeps a direct Helm path (`bootstrap.sh` without `--gitops`) because GitOps needs a pushed repository.

## Alternatives considered
* **Flux CD**: equally capable (also CNCF graduated). Argo CD was chosen for its UI, which makes sync status, waves
  and drift visible at a glance, and for its health assessment of custom resources.
* **CI-driven `helm upgrade`** (push model): simpler, but the CI system needs cluster-admin credentials, drift goes
  unnoticed and the cluster's state is not declared anywhere.

## Consequences
* Every change to an environment is a reviewed commit; the Git log is the deployment log.
* Secrets must not be in Git in plain text: the chart's dev Secret is for local use only; real environments use
  External Secrets Operator or Sealed Secrets with `secrets.create: false` (same names and keys).
* Bootstrap resources outside the chart (the realm ConfigMap generated from `infra/keycloak/payguard-realm.json`,
  operators) are created by `bootstrap.sh` or, at scale, by additional Applications ("app of apps").
