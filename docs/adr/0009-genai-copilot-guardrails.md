# ADR-0009: GenAI analyst copilot: local model, read-only tools, human in the loop

- **Status:** Accepted

## Context
Analysts spend time collecting context and writing narratives. Large language models help with both, but in a bank
they raise data-protection, reliability (hallucination, malformed output), security (prompt injection) and governance
(auditability, model risk) concerns. The project must also stay free.

## Decision
- **Spring AI 2.0** in a dedicated `ai-copilot-service`. The provider is configuration: a **local Ollama model** by default
  (free; data stays on the machine), or any OpenAI-compatible endpoint.
- **Advisory only:** tools are read-only (no approve/decline/freeze), run with the analyst's own token, and the UI
  states that the analyst decides.
- **Grounding:** deterministic evidence gathering + RAG over internal playbooks (pgvector, incremental ingestion).
- **Reliability:** structured output validated against allowed values and ranges; a deterministic fallback when the
  model is unavailable or invalid; results cached per case.
- **Security:** PII redaction, prompt-injection detection and delimiting of untrusted data, input length limits, API-key
  protected MCP endpoint, not exposed through the gateway.
- **Governance:** AI interaction audit (type, actor, model, outcome, latency, input hash, guardrail flags) and metrics.
- **Interoperability:** the same tools are exposed through an MCP server for external AI assistants.

## Consequences
- Small local models are weaker than hosted frontier models; the design (grounding, validation, fallback) keeps the
  feature useful and safe anyway, and a bigger model is one environment variable away.
- Extra moving parts (Ollama, vector store) are isolated in the `ai` compose profile and are optional.
