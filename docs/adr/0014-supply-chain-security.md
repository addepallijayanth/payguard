# ADR-0014: Software supply-chain security (SBOM, provenance, cosign, Trivy)

- **Status:** Accepted

## Context
A payments system is only as trustworthy as what it runs. Recent incidents made the risk concrete: in March 2026 the
`aquasecurity/trivy-action` and `setup-trivy` tags were force-pushed to an infostealer and malicious Trivy binaries and
images were published (GHSA-69fq-xp46-6x23), so even security tools in CI can be the attack vector. The project needs
to know what is inside each image, prove where it was built, let deployers verify it, and catch vulnerable
dependencies and leaked secrets before they ship, at zero cost.

## Decision
**Build and release** (`.github/workflows/release.yml`, on `v*` tags):
* Images build with BuildKit on native amd64 and arm64 runners and are merged into one manifest list in GHCR.
* BuildKit attaches an **SBOM** (`sbom: true`) and **SLSA provenance** (`provenance: mode=max`) to every image.
* `actions/attest` adds GitHub **artifact attestations** for build provenance and for a CycloneDX SBOM, verifiable with
  `gh attestation verify`.
* **cosign keyless signing** (Sigstore Fulcio + Rekor, identity = the release workflow via GitHub OIDC); the workflow
  verifies its own signature, and deployers verify with `cosign verify --certificate-identity-regexp ...`.
  No signing keys exist to leak.

**Continuous scanning** (`.github/workflows/security.yml`):
* **Trivy** filesystem scan (vulnerable dependencies, committed secrets) and config scan (Dockerfiles, Kubernetes and
  Helm, Terraform), uploaded as SARIF to GitHub code scanning.
* **CodeQL** (`security-extended`) for Java, Python, JavaScript/TypeScript and the workflows themselves.
* **Gitleaks** over the full git history, with an allowlist limited to the documented local demo values.
* **Dependency review** blocks pull requests that add dependencies with high or critical vulnerabilities.

**Hygiene:**
* Actions pinned to verified major versions, or to full immutable releases where no major tag exists (setup-uv,
  cosign-installer, trivy-action `v0.36.0` with an explicit Trivy version); Dependabot keeps them current with a 7-day
  cooldown (5 days for application dependencies) so a freshly compromised release is not adopted immediately.
* Least-privilege workflow permissions (`contents: read` by default; `id-token`/`attestations`/`packages: write` only in
  the jobs that sign and publish).
* Runtime hardening in the chart: non-root, read-only root filesystem, no capabilities, seccomp `RuntimeDefault`, no
  service-account tokens, default-deny NetworkPolicies.

## Alternatives considered
* **Key-based cosign signing**: works offline but creates a long-lived secret to protect and rotate; keyless ties the
  signature to the workflow identity instead.
* **Snyk / commercial scanners**: strong, but not free at this scope; Trivy + CodeQL + Dependabot cover the needs.
* **Pinning every action to a commit SHA**: the strongest pin, but much harder to review and update by hand; the
  project uses major or immutable release tags plus Dependabot, and SHA pinning remains a one-line change per action.

## Consequences
* Every release image has a verifiable answer to "what is inside?" (SBOM), "who built it, from which commit?"
  (provenance) and "is it the one we built?" (signature).
* A cluster can enforce it at admission time (Kyverno or Sigstore policy-controller verifying the cosign identity)
  without changing the pipeline.
* Scans are report-first (SARIF in the Security tab) with gates where they do not block unrelated work (dependency
  review on PRs); teams can tighten them (fail on critical) once the baseline is clean.
