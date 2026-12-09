# PayGuard on Azure Kubernetes Service (optional, costs money)

> **Nothing in this folder is ever applied automatically.** CI only runs `terraform fmt -check`,
> `terraform init -backend=false` and `terraform validate`. Running `terraform apply` creates billable resources in
> *your* subscription. The free paths are kind on your laptop ([`deploy/k8s`](../../k8s/README.md)) and Oracle Cloud
> Always Free ([`deploy/oracle`](../../oracle/README.md)).

This Terraform creates the smallest AKS setup that runs PayGuard, as an infrastructure-as-code reference:

| Resource | Configuration |
|---|---|
| Resource group | `rg-payguard-dev` (tags: project, environment, managed_by, purpose) |
| AKS cluster | **Free** control-plane tier, Kubernetes version chosen by AKS, automatic patch upgrades, node-image OS upgrades, OIDC issuer + Workload Identity, image cleaner, local accounts kept (no Entra ID group needed) |
| Node pool | **1 x Standard_D2ads_v5** (2 vCPU / 8 GB) with an **ephemeral OS disk** (no managed OS disk to pay for). B-series is cheaper but not allowed for AKS system pools |
| Networking | Azure CNI Overlay powered by Cilium (enforces the chart's NetworkPolicies), Standard load balancer, optional API-server IP allow-list |
| Budget (optional) | `azurerm_consumption_budget_resource_group`: e-mail at 50% and 80% of actual spend and 100% of forecast |

Provider: `hashicorp/azurerm ~> 4.81` (the last 4.x line; 5.x exists since July 2026 and is a deliberate upgrade).

## What it costs (honest numbers)

Linux pay-as-you-go prices from the Azure Retail Prices API, December 2026 (USD; 730 hours/month). Prices change and
differ by region: confirm with the [pricing calculator](https://azure.microsoft.com/pricing/calculator/) before you
apply anything.

| Item | Central India | East US | Notes |
|---|---|---|---|
| AKS control plane, Free tier | $0 | $0 | No uptime SLA (Standard tier: $0.10/h, about $73/month). See the note below |
| 1 x Standard_D2ads_v5 node | ~$49/month ($0.0671/h) | ~$75/month ($0.103/h) | Ephemeral OS disk on the VM's 75 GB local SSD |
| Standard Load Balancer (first 5 rules) | ~$18/month | ~$18/month | Created by AKS for outbound traffic and used by Traefik's LoadBalancer Service |
| 2 x Standard public IPv4 | ~$7/month | ~$7/month | One for AKS outbound, one for Traefik |
| Azure Disks for Kafka and PostgreSQL PVCs (2 x 8 GiB Standard SSD) | ~$1-2/month | ~$1-2/month | `managed-csi` StorageClass |
| Log Analytics / Container Insights | $0 | $0 | Not enabled on purpose (ingestion is billed per GB) |
| Outbound data | first 100 GB/month free | same | |
| **Total, running 24 x 7** | **~$76/month (~INR 6,500)** | **~$102/month** | |
| **Total, cluster stopped (`az aks stop`)** | **~$27/month** | **~$27/month** | Compute stops; load balancer, public IPs and disks keep billing |
| **After `terraform destroy`** | **$0** | **$0** | Everything, including the node resource group, is deleted |

Note: the Retail Prices API also lists an AKS meter "FreeTierInfrastructureCost Uptime SLA" at $0.05/h effective
2026-10-01, while Microsoft's AKS pricing page still says Free-tier cluster management is free. Check your first
invoice or Cost analysis after one day; if it applies, add about $36/month.

With the $100 Azure for Students credit, a 24 x 7 cluster lasts about five weeks in Central India. Stopping it when you
are not demoing (or destroying it and re-creating it in ~10 minutes) stretches the credit over months.

## Azure for Students (no credit card)

* $100 of credit for 12 months, no credit card, renewable each year while you are a student; sign up with your school
  e-mail at https://azure.microsoft.com/free/students/.
* When the credit runs out the subscription is **disabled, not charged**: that is the hard spending cap. Watch the
  remaining credit at https://www.microsoftazuresponsorships.com/balance.
* **Cost Management budgets are not supported on the Azure for Students offer**, so set `budget_enabled = false`
  (otherwise the budget resource fails to create).
* Student subscriptions usually allow only a handful of regions (Policy -> Assignments -> "Allowed resource
  deployment regions") and have small vCPU quotas. Check before applying:
  `az vm list-usage -l centralindia -o table` (the Dadsv5 family needs at least 2 free vCPUs).
* Pay-as-you-go accounts: keep `budget_enabled = true` and set `budget_alert_email`. Budgets alert; they do not stop
  anything.

## Create the cluster

```bash
az login
az account set --subscription "<subscription name or id>"
export ARM_SUBSCRIPTION_ID="$(az account show --query id -o tsv)"

cd deploy/azure/terraform
cp terraform.tfvars.example terraform.tfvars   # edit: region, budget, your IP for the API allow-list
terraform init
terraform plan -out tfplan                       # read it: one resource group, one AKS cluster, optional budget
terraform apply tfplan                           # about 5-10 minutes

$(terraform output -raw get_credentials_command)
kubectl get nodes
```

## Deploy PayGuard with the GHCR images

1. **Publish images:** push a tag (`git tag v1.0.0 && git push origin v1.0.0`). `.github/workflows/release.yml` builds
   multi-arch images, pushes them to `ghcr.io/<owner>/payguard-<service>:1.0.0`, attaches SBOM + provenance and signs
   them with cosign. Make the packages public (GitHub -> Packages -> each package -> Settings) or create an
   image-pull secret (see `values-aks.yaml`).

2. **Platform components** (same pinned versions as on kind; run from the repository root):

   ```bash
   kubectl apply --server-side -f https://github.com/kubernetes-sigs/gateway-api/releases/download/v1.7.0/standard-install.yaml
   helm repo add traefik https://traefik.github.io/charts
   helm repo add cnpg https://cloudnative-pg.github.io/charts
   helm repo add kedacore https://kedacore.github.io/charts
   helm repo add jetstack https://charts.jetstack.io
   helm repo update
   helm upgrade --install traefik traefik/traefik --version 43.1.0 -n traefik --create-namespace -f deploy/k8s/values/traefik-cloud.yaml --wait
   helm upgrade --install strimzi oci://quay.io/strimzi-helm/strimzi-kafka-operator --version 1.3.1 -n strimzi --create-namespace -f deploy/k8s/values/strimzi.yaml --wait
   helm upgrade --install cnpg cnpg/cloudnative-pg --version 0.29.2 -n cnpg-system --create-namespace -f deploy/k8s/values/cloudnative-pg.yaml --wait
   helm upgrade --install keda kedacore/keda --version 2.21.1 -n keda --create-namespace -f deploy/k8s/values/keda.yaml --wait
   # cert-manager with Gateway API support, for the Let's Encrypt certificate (use the current v1.x release)
   helm upgrade --install cert-manager jetstack/cert-manager -n cert-manager --create-namespace \
     --set crds.enabled=true --set config.enableGatewayAPI=true --wait
   kubectl get svc traefik -n traefik     # EXTERNAL-IP, e.g. 20.0.0.10
   ```

3. **Host name and HTTPS.** The SPA's PKCE login needs a secure context, so outside `localhost` it must be served over
   HTTPS. Use a domain you own or the free wildcard DNS sslip.io: with the IP above, `payguard.20-0-0-10.sslip.io`
   resolves to `20.0.0.10`. Replace `CHANGE-ME` in `deploy/helm/payguard/values-aks.yaml` (host name, GHCR owner).
   Then issue a certificate with an HTTP-01 challenge solved through the Gateway:

   ```yaml
   # kubectl apply -f - (after the chart below created the Gateway)
   apiVersion: cert-manager.io/v1
   kind: ClusterIssuer
   metadata:
     name: letsencrypt
   spec:
     acme:
       server: https://acme-v02.api.letsencrypt.org/directory
       email: you@example.com
       privateKeySecretRef:
         name: letsencrypt-account
       solvers:
         - http01:
             gatewayHTTPRoute:
               parentRefs:
                 - name: payguard-gateway
                   namespace: payguard
                   kind: Gateway
   ---
   apiVersion: cert-manager.io/v1
   kind: Certificate
   metadata:
     name: payguard-tls
     namespace: payguard
   spec:
     secretName: payguard-tls
     dnsNames: ["payguard.20-0-0-10.sslip.io"]
     issuerRef:
       name: letsencrypt
       kind: ClusterIssuer
   ```

4. **Keycloak realm** with the cloud redirect URI added for the `payguard-web` client (the realm file only allows
   localhost):

   ```bash
   kubectl create namespace payguard
   # Requires jq; or add the URI later in the Keycloak admin console (Clients -> payguard-web -> Valid redirect URIs).
   jq '(.clients[] | select(.clientId=="payguard-web") | .redirectUris) += ["https://payguard.20-0-0-10.sslip.io/*"]' \
     infra/keycloak/payguard-realm.json > /tmp/payguard-realm.json
   kubectl -n payguard create configmap payguard-keycloak-realm --from-file=payguard-realm.json=/tmp/payguard-realm.json
   ```

5. **Install** (infrastructure first, then the services, exactly as `bootstrap.sh` does on kind):

   ```bash
   helm upgrade --install payguard deploy/helm/payguard -n payguard -f deploy/helm/payguard/values-aks.yaml \
     --set global.image.tag=1.0.0 --set apps.enabled=false --wait --timeout 20m
   kubectl -n payguard wait kafka/payguard-kafka --for=condition=Ready --timeout=15m
   kubectl -n payguard wait cluster.postgresql.cnpg.io/payguard-pg --for=condition=Ready --timeout=15m
   helm upgrade --install payguard deploy/helm/payguard -n payguard -f deploy/helm/payguard/values-aks.yaml \
     --set global.image.tag=1.0.0 --wait --timeout 20m
   ```

   Open `https://payguard.20-0-0-10.sslip.io/`. The release images are signed: verify one with
   `cosign verify ghcr.io/<owner>/payguard-payment-service:1.0.0 --certificate-identity-regexp '^https://github.com/<owner>/<repo>/' --certificate-oidc-issuer https://token.actions.githubusercontent.com`.

A single 2 vCPU / 8 GB node is tight for the whole platform. If pods stay `Pending`, set `node_count = 2` (doubles the
compute line) rather than raising resource limits.

## Stop spending

```bash
$(terraform output -raw stop_command)    # pause: compute stops; LB, public IPs and disks still bill (~$27/month)
$(terraform output -raw start_command)   # resume (the API server IP may change; re-run get-credentials)
terraform destroy                        # delete everything: resource group, cluster, node resource group, budget
```

`az aks stop` keeps the cluster state for up to 12 months; start it no sooner than 15-30 minutes after stopping. For
a demo that happens once a month, `terraform destroy` and a fresh `apply` is cheaper and takes about 10 minutes.

## Files

| File | Purpose |
|---|---|
| `versions.tf` | Terraform >= 1.9, azurerm ~> 4.81, provider settings, optional remote state |
| `main.tf` | Resource group, AKS cluster, budget |
| `variables.tf` | Inputs with sensible defaults (region, VM size, node count, API allow-list, budget) |
| `outputs.tf` | Names, OIDC issuer, ready-to-run `get-credentials`, `stop` and `start` commands |
| `terraform.tfvars.example` | Copy to `terraform.tfvars` |
