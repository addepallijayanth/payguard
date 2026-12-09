# PayGuard always on for INR 0: Oracle Cloud Always Free + k3s

Oracle Cloud Infrastructure (OCI) gives every account an **Always Free** Arm (Ampere A1) allowance that does not
expire, which is enough to keep a trimmed PayGuard online 24 x 7 as a public demo, at no cost. This guide runs it
on a single VM with [k3s](https://k3s.io/) (a CNCF-certified lightweight Kubernetes) and the same Helm chart and
operators as the kind setup.

## Read this first (limits as of December 2026)

| Always Free item | Allowance | What PayGuard uses |
|---|---|---|
| Ampere A1 compute (VM.Standard.A1.Flex) | **1,500 OCPU-hours and 9,000 GB-hours per month = 2 OCPU and 12 GB of memory** running all month | One VM with 2 OCPU / 12 GB |
| Block storage (boot + block volumes) | 200 GB total, 5 backups | 100 GB boot volume (PVCs live on it) |
| Outbound data | 10 TB/month | A demo uses a tiny fraction |
| Flexible Load Balancer | 1 (10 Mbps) | Not needed: k3s binds ports 80/443 on the VM |

* **The A1 allowance was halved in mid-2026.** Oracle's documentation now states 1,500 OCPU-hours / 9,000 GB-hours,
  "equivalent to 2 OCPUs and 12 GB of memory"; older guides (and older versions of this README) say 4 OCPU / 24 GB.
  Plan for 2 / 12. Reports differ on whether pay-as-you-go accounts keep the old allowance; do not rely on it.
* **Sign-up needs a credit or debit card** for identity verification (a temporary authorisation that the bank
  releases; prepaid and virtual cards are usually refused). You are not charged while you stay within Always Free.
* **Home region:** Always Free compute runs only in your home region, chosen at sign-up and effectively permanent.
  Pick one close to you that offers A1 (for India: Mumbai or Hyderabad).
* **"Out of host capacity"** is common for A1 in busy regions: retry later or in another availability domain.
  Upgrading the account to pay-as-you-go often helps and Always Free resources stay free, but then other resources
  *can* bill, so create a budget alert (step 9).
* **Idle reclamation:** Oracle may reclaim Always Free instances that are idle for 7 days (95th percentile CPU,
  network and, for A1, memory all below 20%). A running PayGuard uses well over 20% of 12 GB of memory, so it is not
  idle by that definition.

PayGuard fits in 12 GB without the AI copilot and without the monitoring stack (about 7.5 GB of requests including
k3s). Use kind on your laptop for those.

## 1. Create the VM

1. Sign up at https://www.oracle.com/cloud/free/ and choose the home region.
2. **Networking -> Virtual cloud networks -> Start VCN Wizard -> "Create VCN with Internet Connectivity"**.
3. **Compute -> Instances -> Create instance**:
   * Image: **Canonical Ubuntu 24.04** (aarch64). Shape: **Ampere, VM.Standard.A1.Flex, 2 OCPU, 12 GB**.
   * Networking: the public subnet of the new VCN, assign a public IPv4 address.
   * SSH keys: upload your public key (or let OCI generate a pair and download it).
   * Boot volume: **100 GB** (the free quota is 200 GB in total).
4. Note the public IP, for example `129.146.10.20`.

## 2. Open the network

**VCN security list** (Networking -> your VCN -> Security Lists -> Default -> Add Ingress Rules):

| Source CIDR | Protocol / port | Purpose |
|---|---|---|
| `0.0.0.0/0` | TCP 80 | HTTP (ACME challenge, redirect) |
| `0.0.0.0/0` | TCP 443 | HTTPS |
| `<your IP>/32` | TCP 6443 | Kubernetes API (only if you run kubectl from your laptop) |

Also narrow the default SSH rule (TCP 22) to `<your IP>/32`.

**OS firewall:** Oracle's Ubuntu images ship iptables rules that reject everything except SSH, even after the
security list allows a port. Insert ACCEPT rules above the REJECT rule and persist them:

```bash
ssh ubuntu@129.146.10.20
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 6443 -j ACCEPT
# k3s pod and service networks must reach the node (translation of k3s's documented ufw rules)
sudo iptables -I INPUT 6 -s 10.42.0.0/16 -j ACCEPT
sudo iptables -I INPUT 6 -s 10.43.0.0/16 -j ACCEPT
sudo netfilter-persistent save
sudo iptables -L INPUT --line-numbers   # the new rules must appear above the REJECT line
```

(Do not enable ufw on these images; Oracle recommends editing iptables directly.)

## 3. Install k3s and Helm

```bash
curl -sfL https://get.k3s.io | INSTALL_K3S_EXEC="server --write-kubeconfig-mode=644 --tls-san=129.146.10.20" sh -
sudo kubectl get nodes                      # Ready after ~30 s
mkdir -p ~/.kube && cp /etc/rancher/k3s/k3s.yaml ~/.kube/config
sudo snap install helm --classic
```

Current k3s releases (v1.37) bundle **Traefik v3** and install the **Gateway API CRDs** by default, and k3s's
ServiceLB binds ports 80/443 on the VM, so no paid OCI load balancer is needed. k3s also enforces NetworkPolicy.

Optional, to use kubectl and Helm from your laptop: copy `/etc/rancher/k3s/k3s.yaml`, replace `127.0.0.1` with the
public IP and keep port 6443 restricted to your IP.

## 4. Turn on Traefik's Gateway API provider

```bash
sudo tee /var/lib/rancher/k3s/server/manifests/traefik-config.yaml > /dev/null <<\EOF
apiVersion: helm.cattle.io/v1
kind: HelmChartConfig
metadata:
  name: traefik
  namespace: kube-system
spec:
  valuesContent: |-
    providers:
      kubernetesGateway:
        enabled: true
    gateway:
      enabled: false
    additionalArguments:
      - --entryPoints.web.transport.respondingTimeouts.readTimeout=0s
      - --entryPoints.websecure.transport.respondingTimeouts.readTimeout=0s
EOF
kubectl -n kube-system get gatewayclass,pods -l app.kubernetes.io/name=traefik   # GatewayClass "traefik"
```

## 5. Operators and cert-manager

Same pinned versions as kind (all publish arm64 images). Clone the repository on the VM (or copy it) and run from its
root:

```bash
helm repo add cnpg https://cloudnative-pg.github.io/charts
helm repo add kedacore https://kedacore.github.io/charts
helm repo add jetstack https://charts.jetstack.io
helm repo update
helm upgrade --install strimzi oci://quay.io/strimzi-helm/strimzi-kafka-operator --version 1.3.1 -n strimzi --create-namespace -f deploy/k8s/values/strimzi.yaml --wait
helm upgrade --install cnpg cnpg/cloudnative-pg --version 0.29.2 -n cnpg-system --create-namespace -f deploy/k8s/values/cloudnative-pg.yaml --wait
helm upgrade --install keda kedacore/keda --version 2.21.1 -n keda --create-namespace -f deploy/k8s/values/keda.yaml --wait
helm upgrade --install cert-manager jetstack/cert-manager -n cert-manager --create-namespace \
  --set crds.enabled=true --set config.enableGatewayAPI=true --wait
```

## 6. Host name, images and realm

1. **Host name:** sslip.io is a free wildcard DNS: `payguard.129-146-10-20.sslip.io` resolves to `129.146.10.20`.
   HTTPS is required because the browser login (PKCE) only works on HTTPS or localhost.
2. **Images:** push a `v*` tag so `.github/workflows/release.yml` publishes multi-arch (amd64 + arm64) images to
   `ghcr.io/<owner>/payguard-<service>`; make the packages public.
3. Edit [`values-oracle.yaml`](values-oracle.yaml): replace `CHANGE-ME` (host name and GHCR owner).
4. Realm with the public redirect URI added to `payguard-web`:

   ```bash
   kubectl create namespace payguard
   sudo apt-get install -y jq
   jq '(.clients[] | select(.clientId=="payguard-web") | .redirectUris) += ["https://payguard.129-146-10-20.sslip.io/*"]' \
     infra/keycloak/payguard-realm.json > /tmp/payguard-realm.json
   kubectl -n payguard create configmap payguard-keycloak-realm --from-file=payguard-realm.json=/tmp/payguard-realm.json
   ```

## 7. Install PayGuard

```bash
helm upgrade --install payguard deploy/helm/payguard -n payguard -f deploy/oracle/values-oracle.yaml \
  --set global.image.tag=1.0.0 --set apps.enabled=false --wait --timeout 20m
kubectl -n payguard wait kafka/payguard-kafka --for=condition=Ready --timeout=15m
kubectl -n payguard wait cluster.postgresql.cnpg.io/payguard-pg --for=condition=Ready --timeout=15m
helm upgrade --install payguard deploy/helm/payguard -n payguard -f deploy/oracle/values-oracle.yaml \
  --set global.image.tag=1.0.0 --wait --timeout 20m
```

## 8. Certificate

Apply a Let's Encrypt `ClusterIssuer` (HTTP-01 through the Gateway) and a `Certificate` named `payguard-tls` for your
host, exactly as shown in [`deploy/azure/terraform/README.md`](../azure/terraform/README.md) (step 3), with your
sslip.io name. After a minute `kubectl get certificate -n payguard` shows `READY=True` and
`https://payguard.129-146-10-20.sslip.io/` serves the app.

## 9. Keep it at INR 0

* Stay inside the table at the top: one A1 VM with at most 2 OCPU / 12 GB, at most 200 GB of block storage, no paid
  load balancer, no extra public IPs.
* **Billing & Cost Management -> Budgets -> Create budget** for the compartment with an alert at INR 1 (or USD 1):
  any unexpected charge e-mails you the same day. Budgets are free.
* Check **Billing -> Cost analysis** after the first week: it should show zero.
* Free accounts: resources beyond the Always Free limits are stopped, not billed. Pay-as-you-go accounts: they are
  billed, so the budget alert matters.

## Day-2 notes

* Upgrades: `helm upgrade` with a new `global.image.tag`, or point Argo CD at `values-oracle.yaml`
  ([`deploy/argocd`](../argocd/README.md)).
* Backups: CloudNativePG supports scheduled backups to S3-compatible object storage; OCI Object Storage has an Always
  Free tier (20 GB) with an S3-compatible API.
* The VM reboots for kernel updates are your job (`sudo apt-get upgrade && sudo reboot`); k3s and every pod come back
  automatically.
