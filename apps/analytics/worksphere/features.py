"""Deterministic, offline feature provider compatible with token-hash-v1."""
import hashlib
import math
import re
import time
from collections.abc import Callable

Provider = Callable[[str], list[float]]


class Throttled(Exception):
    """Provider adapters can signal a retryable rate limit."""


def embed(text: str) -> list[float]:
    vector = [0.0] * 256
    for word in re.findall(r"[^\W_]+", text.lower()) or [text]:
        vector[hashlib.sha256(word.encode()).digest()[0]] += 1
    norm = math.hypot(*vector)
    return [value / norm for value in vector]


def chunks(title: str):
    return re.findall(r"(?:.{1,64}(?:\s|$)|.{1,64})", title)


def generate(provider: Provider, text: str) -> list[float]:
    for attempt in range(3):
        try:
            vector = provider(text)
            if len(vector) != 256 or not math.isclose(math.hypot(*vector), 1, abs_tol=1e-6):
                raise ValueError("Invalid embedding")
            return vector
        except (Throttled, TimeoutError, ConnectionError):
            if attempt == 2:
                raise
            time.sleep(0.05 * 2**attempt)
    raise AssertionError("Unreachable")
