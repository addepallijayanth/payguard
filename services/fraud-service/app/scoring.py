"""Scoring orchestration: features -> model -> rules -> decision -> reasons (+ state writes)."""

import time

from app.clock import to_epoch_ms
from app.decision import decide
from app.features.engine import FeatureEngine
from app.features.store import PaymentAttempt
from app.feedback import FeedbackStore
from app.metrics import DECISIONS, RULE_HITS, SCORE, SCORING_LATENCY
from app.model.explain import model_reasons, rule_reasons
from app.model.scorer import RiskModel
from app.rules.engine import build_rule_context
from app.rules.manager import RulesManager
from app.schemas import RiskScored, ScoreRisk


def to_attempt(command: ScoreRisk) -> PaymentAttempt:
    return PaymentAttempt(
        payment_id=command.payment_id,
        customer_id=command.customer_id,
        from_account_id=command.from_account_id,
        to_account_id=command.to_account_id,
        amount_minor=command.amount_minor,
        currency=command.currency,
        channel=command.channel,
        merchant_category=command.merchant_category or None,
        device_id=command.device_id or None,
        ip_address=command.ip_address or None,
        country=command.country or None,
        occurred_at_ms=to_epoch_ms(command.initiated_at),
    )


class ScoringService:
    def __init__(
        self,
        engine: FeatureEngine,
        rules: RulesManager,
        model: RiskModel,
        feedback: FeedbackStore,
    ) -> None:
        self._engine = engine
        self._rules = rules
        self._model = model
        self._feedback = feedback

    @property
    def model(self) -> RiskModel:
        return self._model

    async def score(self, command: ScoreRisk, *, dry_run: bool) -> RiskScored:
        """Score a payment. ``dry_run`` (what-if) never mutates velocity/profile/graph state."""
        started = time.perf_counter()
        attempt = to_attempt(command)
        features = await self._engine.compute(attempt)
        output = self._model.predict(features)
        score = round(output.score, 4)
        ruleset = self._rules.current
        hits = ruleset.evaluate(build_rule_context(features, attempt, ruleset.blocked_countries))
        decision = decide(score, (hit.action for hit in hits), ruleset.thresholds)
        reasons = rule_reasons(hits) + model_reasons(output.contributions, features, attempt)

        if not dry_run:
            await self._engine.record_attempt(attempt, score)
            await self._feedback.save_scoring_snapshot(
                attempt.payment_id,
                features,
                model_version=self._model.version,
                score=score,
                initiated_at_ms=attempt.occurred_at_ms,
            )
        elapsed = time.perf_counter() - started
        if not dry_run:
            SCORING_LATENCY.observe(elapsed)
            SCORE.observe(score)
            DECISIONS.labels(decision=decision.value).inc()
            for hit in hits:
                RULE_HITS.labels(rule=hit.rule_id).inc()

        return RiskScored(
            payment_id=attempt.payment_id,
            score=score,
            decision=decision,
            reasons=reasons,
            rules_triggered=[hit.rule_id for hit in hits],
            model_version=self._model.version,
            latency_ms=round(elapsed * 1000.0, 3),
            features={name: round(value, 6) for name, value in features.as_dict().items()},
        )
