# Knowly

**Knowly** is an AI-powered learning assistant and document Q&A workspace. Upload your own PDF, Markdown, or text files and ask questions in plain English—Knowly answers with real-time streaming responses, exact inline source citations, and curated YouTube tutorial recommendations whenever you ask a learning or how-to question.

---

## Features

- **Document Q&A (RAG) with Citations**: Upload PDF, TXT, or MD files (up to 10 MB). Answers cite exact source chunks (`[1]`, `[2]`) that expand inline to show the matched text and similarity score.
- **Smart YouTube Tutorial Discovery**: Detects learning/how-to intent via a lightweight JSON classification step and surfaces the top 3 ranked YouTube tutorials (excluding Shorts, preferring >4 min videos with higher views), cached for 24 hours.
- **Real-Time Streaming Chat**: Server-Sent Events (SSE) token streaming, syntax-highlighted code blocks with copy buttons, typing indicator, smart auto-scroll, stop-generating control, and retry on error.
- **Conversation History**: Persistent threads grouped by *Today*, *Yesterday*, *Previous 7 days*, and *Older*, with inline rename and delete confirmation.
- **Authentication & Multi-Tenant Isolation**: Firebase Auth (Google + Email/Password) with server-side ID token verification. Every database record and vector search is strictly scoped to the user's verified Firebase `uid`.
- **Responsive Light & Dark UI**: Built for desktop and mobile (375px+) with collapsible sidebar, keyboard accessibility, and loading skeletons.

---

## Architecture

```mermaid
flowchart LR
  User["Browser (React + Vite)"] -->|Firebase ID Token| Auth["Firebase Auth"]
  User -->|HTTPS + Bearer JWT| API["FastAPI Backend (Render)"]
  API -->|Verify JWT| Admin["Firebase Admin SDK"]
  API -->|Embed & Stream| Gemini["Google Gemini API"]
  API -->|Vector Search & CRUD| DB[("Supabase Postgres + pgvector")]
  API -->|Search & Metadata| YT["YouTube Data API v3"]
```

---

## How the RAG Pipeline Works

Retrieval-Augmented Generation (RAG) lets Knowly answer questions from your private documents instead of guessing:

1. **Extract**: When you upload a PDF, TXT, or MD file, the backend extracts plain text (using `pypdf` for PDFs).
2. **Chunk**: The text is split into overlapping pieces (~800 characters each with 100-character overlap), breaking on paragraph and sentence boundaries so ideas stay intact.
3. **Embed**: Each chunk is converted into a 768-dimensional vector using Gemini (`gemini-embedding-2`)—a numerical representation of its meaning.
4. **Store**: The chunks and their vectors are saved in Supabase Postgres with `pgvector` and an HNSW index for fast similarity search.
5. **Retrieve & Answer**: When you ask a question, Knowly embeds your question, runs `match_chunks` (filtered strictly to your `user_id`, ignoring matches below `0.55` cosine similarity), injects the top 5 chunks + recent chat history into Gemini, and streams the answer back with `[1]`, `[2]` citations.

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | React 18, Vite, Tailwind CSS, React Router, Lucide Icons |
| **Backend** | Python, FastAPI, Uvicorn, SlowAPI (rate limiting) |
| **Authentication** | Firebase Authentication (Client SDK + `firebase-admin`) |
| **Database & Vectors** | Supabase PostgreSQL + `pgvector` (HNSW index) |
| **LLM & Embeddings** | Google Gemini API (`google-genai` SDK) |
| **Video Discovery** | YouTube Data API v3 |

---

## Local Setup

### Prerequisites
- Node.js 18+
- Python 3.11+
- A Firebase project (Authentication enabled for Google & Email/Password)
- A Supabase project (run `backend/supabase/schema.sql` in the SQL Editor)
- Google Gemini API key & YouTube Data API v3 key

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
```

Create `backend/.env` (see Environment Variables below) and place your Firebase service account JSON at `backend/firebase-service-account.json`.

Run the server:

```powershell
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend

```powershell
cd frontend
npm install
```

Create `frontend/.env` (see Environment Variables below), then start the dev server:

```powershell
npm run dev
```

Open `http://localhost:5173`.

---

## Environment Variables

> Never commit `.env` files or `firebase-service-account.json` to Git.

### Frontend (`frontend/.env` — Vercel)
- `VITE_API_URL`
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`

### Backend (`backend/.env` — Render)
- `GEMINI_API_KEY`
- `GEMINI_CHAT_MODEL`
- `GEMINI_EMBED_MODEL`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `YOUTUBE_API_KEY`
- `FIREBASE_SERVICE_ACCOUNT_PATH` *(for local file path or Render Secret File)*
- `FIREBASE_SERVICE_ACCOUNT` *(optional: raw JSON string instead of a file, ideal for Render)*
- `ALLOWED_ORIGINS` *(comma-separated frontend URLs, e.g. `https://your-app.vercel.app`)*

---

## Deployment

### 1. Backend on Render
A `render.yaml` Blueprint is included at the repository root:
- **Root Directory**: `backend`
- **Build Command**: `pip install --no-cache-dir -r requirements.txt`
- **Start Command**: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- **Health Check Path**: `/health`
- **Firebase Service Account on Render** (choose one):
  - **Option A (Recommended — Env Var)**: Copy the entire contents of your `firebase-service-account.json` onto one line and set it as the `FIREBASE_SERVICE_ACCOUNT` environment variable on Render, with `FIREBASE_SERVICE_ACCOUNT_PATH` left empty.
  - **Option B (Secret File)**: Add a Secret File in Render named `firebase-service-account.json` (mounted at `/etc/secrets/firebase-service-account.json`) and set `FIREBASE_SERVICE_ACCOUNT_PATH=/etc/secrets/firebase-service-account.json`.
- Set `ALLOWED_ORIGINS` to your deployed Vercel URL (no trailing slash).

### 2. Frontend on Vercel
`frontend/vercel.json` is included so React Router paths (`/chat`, `/documents`, `/login`) rewrite cleanly to `index.html`:
- Import the repo in Vercel and set **Root Directory** to `frontend`.
- Add all `VITE_*` environment variables, with `VITE_API_URL` pointing to your Render backend URL (e.g. `https://knowly-api.onrender.com`).

### 3. Firebase Authorized Domains
In **Firebase Console → Authentication → Settings → Authorized domains**, add your deployed Vercel domain (e.g. `your-app.vercel.app` and any custom domain) so Google Sign-In works in production.

---

## Voice Agent (LiveKit)

Knowly's **Conversation Mode** uses **LiveKit Agents** + **LiveKit Inference** for real-time, full-duplex voice conversations (with automatic VAD, turn detection, and interruption handling):

```mermaid
sequenceDiagram
  participant User as Browser (React + LiveKit)
  participant API as FastAPI Backend
  participant LK as LiveKit Cloud Room
  participant Agent as Python Voice Agent

  User->>API: POST /api/livekit/token (Firebase JWT)
  API-->>User: { token, url, conversation_id }
  User->>LK: Connect + publish mic (WebRTC)
  LK->>Agent: Dispatch knowly-voice-agent
  Agent->>LK: Greet user & listen
  User->>LK: Speak question
  Agent->>API: POST /api/agent/retrieve or /videos (X-Agent-Secret)
  API-->>Agent: User-scoped RAG chunks / YouTube cards
  Agent->>LK: Speak reply + publish sources/videos data
  Agent->>API: POST /api/agent/save (save turn to Supabase)
```

### Running the Agent Locally
```powershell
cd agent
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
python agent.py dev
```

### Deploying the Agent to LiveKit Cloud
1. Ensure `lk cloud auth` and `lk agent create` are complete in `agent/`.
2. Set the agent secrets (use your **public Render URL**, never `localhost`):
   ```powershell
   lk agent update-secrets `
     --secrets "KNOWLY_BACKEND_URL=https://your-backend.onrender.com" `
     --secrets "AGENT_SHARED_SECRET=your_long_random_secret" `
     --secrets "LIVEKIT_STT_MODEL=deepgram/nova-3" `
     --secrets "LIVEKIT_LLM_MODEL=openai/gpt-4.1-mini" `
     --secrets "LIVEKIT_TTS_MODEL=cartesia/sonic-3" `
     --secrets "LIVEKIT_TTS_VOICE=9626c31c-bec5-4cca-baa8-f8ba9e84c8bc"
   ```
3. Deploy / redeploy after changes:
   ```powershell
   lk agent deploy
   ```

---

## Future Improvements

- **Document Management**: Support `.docx` / web URL ingestion, multi-file batch uploads, and filtering chat retrieval to specific selected documents.
- **Persistent Caching & Rate Limiting**: Move the 24-hour YouTube search cache and SlowAPI rate-limit storage from in-memory to Redis for multi-worker deployments.
- **Automated Test Suite**: Add `pytest` integration tests for RAG ingestion/retrieval and Playwright end-to-end tests for auth and streaming chat.
- **Streaming Usage & Cost Controls**: Track per-user token usage and upload quotas in Supabase.
