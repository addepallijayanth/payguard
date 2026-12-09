# ADR-0010: Gateway API with Traefik for north-south traffic

- **Status:** Accepted

## Context
The Kubernetes deployment needs one entry point for the SPA, the REST API, the STOMP WebSocket, the aggregated
Swagger UI and Keycloak. The obvious default, the community **ingress-nginx** controller, was retired in March 2026
(no more releases or security fixes), and the `Ingress` API itself is frozen. Its successor is the **Gateway API**
(`gateway.networking.k8s.io/v1`, GA), which separates the infrastructure (`GatewayClass`, `Gateway`) from the
application routes (`HTTPRoute`) and is implemented by many controllers, so routes are portable.

The local environment is kind on a laptop: no cloud load balancer, and traffic arrives through kind's
`extraPortMappings` on host ports 80/443 of one node. It must work on first run on Windows, macOS and Linux.

A second constraint came from the SPA: keycloak-js uses PKCE, which needs the browser's Web Crypto API, available only
on `https://` origins and `http://localhost`. Host names such as `payguard.localtest.me` over plain HTTP cannot log in.

## Decision
* Use the **Gateway API** for all routing: the PayGuard chart owns a `Gateway` (`payguard-gateway`) and two
  `HTTPRoute`s. Everything is served from **one origin** with path-based routing: `/auth` -> Keycloak (served under
  `KC_HTTP_RELATIVE_PATH=/auth`), `/api`, `/ws`, `/openapi`, `/swagger-ui`, `/webjars`, `/v3`, `/swagger-ui.html` ->
  api-gateway, everything else -> the SPA. On kind that origin is `http://localhost`; in the cloud it is an HTTPS host
  with a cert-manager certificate on the Gateway's HTTPS listener.
* Implement it with **Traefik Proxy v3.8** (chart 43.1.0) on kind: the chart takes `hostPort: 80/443` as plain values,
  runs as a single non-root pod pinned to the `ingress-ready` node, handles WebSocket upgrades without configuration,
  and creates the `traefik` GatewayClass. The Gateway API CRDs (v1.7.0 standard channel) are installed separately
  because the chart no longer ships them.
* Traefik specifics, documented next to the values: a Gateway listener's port must equal the Traefik entryPoint port
  (8000 for `web`, 8443 for `websecure`, published on host ports 80/443); `readTimeout` is set to 0 so long-lived
  STOMP connections are not cut after Traefik v3's 60 s default; Services behind routes carry no `appProtocol`.

## Alternatives considered
* **Envoy Gateway** (v1.10): the reference implementation and an excellent choice in a cloud cluster. On kind it
  creates its proxy Deployment and Service dynamically (hashed names) as a `LoadBalancer`, so exposing it on host ports
  needs MetalLB or cloud-provider-kind (which runs with admin rights on Windows/macOS) or a patched NodePort via an
  `EnvoyProxy` resource; there is no official recipe for kind host ports. It also runs two components (controller +
  proxy). More moving parts for the laptop path with no benefit to this project.
* **ingress-nginx**: retired; not acceptable for new work.
* **Istio / Cilium Gateway**: full meshes or a CNI replacement; far heavier than one ingress controller.
* **Separate host names per component** (`auth.*`, `app.*`): rejected because of the PKCE secure-context rule on
  plain HTTP, and because one origin also removes CORS and cookie-domain issues.

## Consequences
* Routes are standard Gateway API resources: moving to Envoy Gateway, Istio or a cloud Gateway controller means
  changing `gateway.className` (and `listenerPort` to 80), not the routes.
* The token issuer is `http://localhost/auth/realms/payguard` on kind; services validate it and fetch keys internally
  from `http://keycloak:8080/auth/...` (contracts section 2).
* Laptop requirement: host ports 80 and 443 must be free.
* Grafana attaches its own `HTTPRoute` (`/grafana`) to the same Gateway from the monitoring namespace
  (`allowedRoutes.namespaces.from: All`).
