-- ============================================================================
-- Knowly — Supabase Postgres + pgvector Schema
-- Run this entire file in the Supabase SQL Editor.
-- ============================================================================

-- 1. Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Documents table
CREATE TABLE IF NOT EXISTS public.documents (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       TEXT NOT NULL,
    title         TEXT,
    file_name     TEXT,
    status        TEXT NOT NULL DEFAULT 'processing',
    chunk_count   INT NOT NULL DEFAULT 0,
    error_message TEXT,
    summary       TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Safe migrations if documents table already exists
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS error_message TEXT;
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS summary TEXT;

-- 3. Chunks table (768-dim for Gemini text-embedding-004)
CREATE TABLE IF NOT EXISTS public.chunks (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
    user_id     TEXT NOT NULL,
    content     TEXT NOT NULL,
    chunk_index INT,
    embedding   VECTOR(768),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Conversations table
CREATE TABLE IF NOT EXISTS public.conversations (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     TEXT NOT NULL,
    title       TEXT NOT NULL DEFAULT 'New chat',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Messages table
CREATE TABLE IF NOT EXISTS public.messages (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    user_id         TEXT NOT NULL,
    role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content         TEXT NOT NULL,
    sources         JSONB NOT NULL DEFAULT '[]'::jsonb,
    videos          JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Indexes on user_id (fast per-user filtering)
CREATE INDEX IF NOT EXISTS idx_documents_user_id     ON public.documents(user_id);
CREATE INDEX IF NOT EXISTS idx_chunks_user_id        ON public.chunks(user_id);
CREATE INDEX IF NOT EXISTS idx_chunks_document_id    ON public.chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON public.conversations(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_user_id      ON public.messages(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_conv_id      ON public.messages(conversation_id);

-- 7. HNSW index for fast cosine similarity search on chunk embeddings
CREATE INDEX IF NOT EXISTS idx_chunks_embedding_hnsw
    ON public.chunks
    USING hnsw (embedding vector_cosine_ops);

-- 8. Vector similarity search RPC function
CREATE OR REPLACE FUNCTION public.match_chunks(
    query_embedding VECTOR(768),
    match_count     INT,
    p_user_id       TEXT
)
RETURNS TABLE (
    id          UUID,
    document_id UUID,
    content     TEXT,
    similarity  FLOAT
)
LANGUAGE sql
STABLE
AS $$
    SELECT
        c.id,
        c.document_id,
        c.content,
        1 - (c.embedding <=> query_embedding) AS similarity
    FROM public.chunks c
    WHERE c.user_id = p_user_id
      AND c.embedding IS NOT NULL
    ORDER BY c.embedding <=> query_embedding ASC
    LIMIT match_count;
$$;

-- 9. Enable Row Level Security on all tables (no public policies = deny all anon/public access)
--    Only the FastAPI backend using the service_role key can read/write.
ALTER TABLE public.documents     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chunks        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages      ENABLE ROW LEVEL SECURITY;
