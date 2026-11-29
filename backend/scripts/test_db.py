"""
Smoke test for Supabase + pgvector setup.

Run from backend/:
    .\.venv\Scripts\python.exe scripts/test_db.py
"""
from __future__ import annotations

import sys
from pathlib import Path

# Allow running directly as `python scripts/test_db.py` from backend/
BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.core.db import (  # noqa: E402
    create_document,
    delete_document,
    insert_chunks,
    match_chunks,
    update_document_status,
)

TEST_USER_ID = "test-firebase-uid-smoke-check"


def main() -> None:
    print("1. Creating test document...")
    doc = create_document(
        user_id=TEST_USER_ID,
        title="Smoke Test Doc",
        file_name="smoke_test.txt",
        status="processing",
    )
    doc_id = doc["id"]
    print(f"   Created document id={doc_id}")

    try:
        # 768-dim unit-ish vector
        fake_embedding = [0.01] * 768

        print("2. Inserting fake chunk with 768-dim embedding...")
        inserted = insert_chunks(
            [
                {
                    "document_id": doc_id,
                    "user_id": TEST_USER_ID,
                    "content": "Knowly uses pgvector HNSW indexes for fast RAG search.",
                    "chunk_index": 0,
                    "embedding": fake_embedding,
                }
            ]
        )
        print(f"   Inserted {len(inserted)} chunk(s)")

        update_document_status(doc_id, TEST_USER_ID, status="ready", chunk_count=1)

        print("3. Running match_chunks RPC...")
        matches = match_chunks(
            query_embedding=fake_embedding,
            user_id=TEST_USER_ID,
            match_count=3,
        )
        print(f"   Found {len(matches)} match(es):")
        for m in matches:
            print(
                f"     - id={m['id']} similarity={m['similarity']:.4f} "
                f"content={m['content']!r}"
            )

        assert len(matches) >= 1, "Expected at least 1 match from match_chunks"
        assert matches[0]["similarity"] > 0.99, "Expected similarity ~1.0"
        print("\nSUCCESS: Supabase + pgvector + match_chunks verified!")
    finally:
        print("4. Cleaning up test document (cascades to chunks)...")
        delete_document(doc_id, TEST_USER_ID)
        print("   Cleanup complete.")


if __name__ == "__main__":
    main()
