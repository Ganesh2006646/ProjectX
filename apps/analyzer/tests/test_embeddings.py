import math

from analyzer.embeddings import lightweight_embedding


def test_hash_embedding_is_normalized_and_repeatable():
    text = "Students coordinate tasks on the course project using Github."
    vector = lightweight_embedding(text)
    assert len(vector) == 384
    assert vector == lightweight_embedding(text.upper())
    assert math.isclose(sum(value * value for value in vector), 1.0)
    related = lightweight_embedding(
        "Students coordinate course project tasks in Github."
    )
    unrelated = lightweight_embedding(
        "Three apples and a sack of roasted coffee beans."
    )
    assert sum(a * b for a, b in zip(vector, related)) > sum(
        a * b for a, b in zip(vector, unrelated)
    )
    assert sum(value * value for value in lightweight_embedding("")) == 1
