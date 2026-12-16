import argparse
import json
import logging
import sqlite3
from datetime import date
from pathlib import Path
from uuid import UUID

from .features import embed
from .pipeline import process


def main():
    parser = argparse.ArgumentParser(description="Process a WorkSphere activity export")
    parser.add_argument("source", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--tenant", required=True, type=UUID)
    parser.add_argument("--as-of", required=True, type=date.fromisoformat)
    parser.add_argument("--batch", default=250, type=int)
    parser.add_argument("--no-ai", action="store_true")
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()
    if args.verbose:
        logging.basicConfig(level=logging.INFO)
    try:
        stats = process(args.source, args.out, args.tenant, args.as_of,
                        batch=args.batch, provider=None if args.no_ai else embed)
    except (OSError, ValueError, sqlite3.Error):
        parser.exit(2, "Processing stopped. Check tenant, input, configuration and output directory.\n")
    print(json.dumps(stats))
    return 1 if stats["rejected"] or stats["feature_failures"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
