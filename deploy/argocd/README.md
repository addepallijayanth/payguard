# GitOps with Argo CD

[Argo CD](https://argo-cd.readthedocs.io/) keeps the cluster in sync with Git: the PayGuard Helm chart in this
repository is the desired state, and every merge to `main` is deployed (and every manual drift reverted) without
anyone running `helm` or `kubectl apply` by hand. Rationale and trade-offs: [ADR-0011](../../docs/adr/0011-gitops-with-argo-cd.md).

## Quick start (kind)

1. Push this repository to GitHub (public repositories need no credentials in Argo CD).
2. Run:

   ```bash
   PAYGUARD_REPO_URL=https://github.com/<you>/payguard.git bash deploy/k8s/bootstrap.sh --gitops
   ```

   The script installs Argo CD, builds and loads the images, creates the realm ConfigMap, rewrites `repoURL` in
   [`application.yaml`](application.yaml) on the fly, applies it and waits until the Application is *Healthy*.

3. Open the UI:

   ```bash
   kubectl port-forward svc/argocd-server -n argocd 8088:80
   # user: admin
   kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d
   ```

   Then browse to http://localhost:8088.

Manual alternative: install Argo CD (`bash deploy/k8s/bootstrap.sh --with-argocd`), edit `repoURL` in
`application.yaml`, then `kubectl apply -f deploy/argocd/application.yaml`.

## How the Application is set up

| Setting | Why |
|---|---|
| `source.path: deploy/helm/payguard` + `valueFiles: [values.yaml, values-kind.yaml]` | The same chart and values as the Helm install; switch to `values-aks.yaml` for AKS |
| `syncPolicy.automated` with `prune` and `selfHeal` | Git is the only way to change the cluster; drift is reverted |
| `ServerSideApply=true` | Large CRD-based resources (Strimzi, CNPG) and field ownership shared with operators |
| `ignoreDifferences` on `Deployment /spec/replicas` + `RespectIgnoreDifferences=true` | KEDA owns replica counts for scaled services; the chart omits `replicas` for them too |
| Sync waves in the chart (`argocd.argoproj.io/sync-wave`) | Config, secrets and NetworkPolicies first, then Kafka/PostgreSQL/Keycloak, then topics and databases, then the services, then autoscalers and routes. Argo CD's built-in health checks for Strimzi and CloudNativePG resources make each wave wait until the previous one is really Ready |
| `retry` with back-off | Operators need a few minutes on a laptop; transient failures heal themselves |
| `resources-finalizer` | Deleting the Application removes the workloads it created |

The Helm test pod is annotated `argocd.argoproj.io/hook: Skip`, so it only runs with `helm test`.

## Promoting a new version

The release workflow (`.github/workflows/release.yml`) builds, signs and pushes images to GHCR on every `v*` tag.
Promotion is a Git change:

```yaml
# deploy/helm/payguard/values-aks.yaml
global:
  image:
    tag: "1.1.0"
```

Commit, merge, and Argo CD rolls the services. For hands-off promotion, add
[Argo CD Image Updater](https://argocd-image-updater.readthedocs.io/) to write the new tag back to Git, or a CI job
that opens the pull request. Rolling back is `git revert`.

## Secrets

The chart's `payguard-secrets` Secret contains local demo values only. In a real GitOps setup secrets never live in
Git in plain text: use [External Secrets Operator](https://external-secrets.io/) (Azure Key Vault, AWS Secrets
Manager, Vault) or [Sealed Secrets](https://github.com/bitnami-labs/sealed-secrets), set `secrets.create: false` and
`postgres.createRoleSecrets: false`, and let the operator create Secrets with the same names and keys.

## Several environments

Use one Application per environment (or an `ApplicationSet` with a list generator), each pointing at its own values
file and namespace (`values-kind.yaml` for local, `values-aks.yaml` for AKS). Keep environment differences in values
files, never in forks of the templates.
