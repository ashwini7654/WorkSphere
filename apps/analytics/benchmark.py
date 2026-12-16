"""Bounded-memory correctness check for the non-AI reporting path."""
import json
import tempfile
import time
import tracemalloc
from datetime import date
from pathlib import Path
from uuid import UUID

from worksphere import process

sample = Path(__file__).parent / "samples/v1/activity.ndjson"
row = json.loads(sample.read_text().splitlines()[0])
for size in (1000, 20000):
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        source = root / "input"
        with source.open("w") as output:
            for i in range(size):
                uid = str(UUID(int=i, version=4))
                print(json.dumps(dict(row, event=uid, task=uid, done=i % 2 == 0)), file=output)
        tracemalloc.start()
        start = time.perf_counter()
        result = process(source, root, UUID(row["tenant"]), date(2026, 12, 16), provider=None)
        elapsed = time.perf_counter() - start
        peak = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
        assert result["events"] == result["tasks"] == size
        assert result["completed"] == result["overdue"] == size // 2
        print(f"{size} rows: {elapsed:.2f}s, peak traced Python allocations {peak / 1024:.0f} KiB")
