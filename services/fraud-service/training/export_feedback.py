"""Export analyst labels (Redis stream ``fraud:labels``) to a CSV that train.py can consume.

    python -m training.export_feedback --redis-url redis://localhost:6379/0 --out data/feedback.csv
    python -m training.train --data data/transactions.csv data/feedback.csv

Each label carries the feature vector captured at scoring time, so retraining uses exactly what
the model saw in production (no recomputation, no leakage of post-decision information).
"""

import argparse
import csv
import json
import os
from pathlib import Path

from redis import Redis

from app.feedback import LABELS_STREAM
from training.dataset import CSV_COLUMNS

BATCH_SIZE = 1000


def export(redis: Redis, out: Path, stream: str = LABELS_STREAM) -> int:
    out.parent.mkdir(parents=True, exist_ok=True)
    written = 0
    with out.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=CSV_COLUMNS, extrasaction="ignore")
        writer.writeheader()
        start = "-"
        while True:
            entries = redis.xrange(stream, min=start, max="+", count=BATCH_SIZE)
            if not entries:
                break
            for entry_id, fields in entries:
                features = json.loads(fields["features"])
                writer.writerow(
                    {
                        "timestamp": fields.get("initiatedAt") or fields.get("labelledAt"),
                        "payment_id": fields.get("paymentId", ""),
                        "scenario": "feedback_fraud" if fields.get("label") == "1" else "feedback_legit",
                        "label": fields.get("label", "0"),
                        **features,
                    }
                )
                written += 1
                start = f"({entry_id}"  # exclusive range start (Redis >= 6.2 / Valkey)
            if len(entries) < BATCH_SIZE:
                break
    return written


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Export fraud labels from Redis to CSV.")
    parser.add_argument("--redis-url", default=os.environ.get("REDIS_URL", "redis://localhost:6379/0"))
    parser.add_argument("--stream", default=LABELS_STREAM)
    parser.add_argument("--out", type=Path, default=Path("data/feedback.csv"))
    args = parser.parse_args(argv)
    client = Redis.from_url(args.redis_url, decode_responses=True, protocol=2)
    try:
        count = export(client, args.out, args.stream)
    finally:
        client.close()
    print(json.dumps({"out": str(args.out), "labels": count}))


if __name__ == "__main__":
    main()
