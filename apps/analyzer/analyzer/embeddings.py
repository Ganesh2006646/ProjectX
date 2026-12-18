"""Small, deterministic feature-hashed embeddings for README similarity."""

import hashlib
import math
import re
from collections import Counter
from itertools import islice

DIMENSIONS = 384
VERSION = "hashed-token-bigram-v1"
TOKENS = re.compile(r"[^\W_]{2,64}", re.UNICODE)


def lightweight_embedding(text: str) -> list[float]:
    tokens = [
        match.group().casefold() for match in islice(TOKENS.finditer(text), 16_000)
    ]
    counts = Counter(tokens)
    counts.update(f"{first} {second}" for first, second in zip(tokens, tokens[1:]))
    vector = [0.0] * DIMENSIONS
    for feature, count in counts.items():
        digest = hashlib.blake2b(feature.encode(), digest_size=8).digest()
        index = int.from_bytes(digest[:4], "big") % DIMENSIONS
        sign = 1 if digest[4] & 1 else -1
        vector[index] += sign * (1 + math.log(count))
    norm = math.sqrt(sum(value * value for value in vector))
    if not norm:
        vector[0] = 1.0
        return vector
    return [value / norm for value in vector]
