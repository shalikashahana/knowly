# Knowly Testing Checklist

Run through this checklist locally (and again after deploying to Vercel + Render) before signing off.

---

## 1. Authentication & Route Protection
- [ ] Visit `/chat` while logged out → automatically redirects to `/login`.
- [ ] Visit `/login` while logged in → automatically redirects to `/chat`.
- [ ] Sign up with a new email & password → account created, redirected to `/chat`.
- [ ] Sign in with an invalid password → friendly inline error message shown.
- [ ] Click **Continue with Google** → popup completes and redirects to `/chat`.
- [ ] Refresh the browser page → user remains logged in.
- [ ] Open sidebar user menu → toggle **Light / Dark theme** and verify persistence on refresh.
- [ ] Click **Sign out** → redirects to `/login`.
- [ ] Call `GET /api/me` without an `Authorization` header → returns `401 Unauthorized`.
- [ ] Call `GET /api/me` with a valid Firebase ID token → returns `{ uid, email, name }`.

---

## 2. Documents & RAG Ingestion
- [ ] Open `/documents` with no files → friendly empty state *"No documents yet"* is visible.
- [ ] Try uploading an unsupported file (e.g. `.jpg` or `.exe`) → rejected with clear error.
- [ ] Try uploading an empty file or >10 MB file → rejected with clear error.
- [ ] Upload a valid `.pdf`, `.txt`, or `.md` file via drag-and-drop → progress bar shows *Uploading* → *Processing* → *Ready* with chunk count.
- [ ] Refresh `/documents` → uploaded document persists in the grid.
- [ ] Delete a document → confirmation modal opens; confirming removes the document and cascades chunks.

---

## 3. RAG Chat & Streaming
- [ ] Open `/chat` (new chat) → personalized greeting + 4 suggestion chips appear.
- [ ] Ask a question whose answer only exists in your uploaded document → answer streams smoothly and cites `[1]`, `[2]`.
- [ ] Click a source chip (`[1] filename`) → expands to show the retrieved chunk text and similarity percentage.
- [ ] Ask a general knowledge question unrelated to your documents → answers from general knowledge and states clearly it did not come from your documents.
- [ ] Click **Stop generating** mid-stream → streaming aborts cleanly without crashing.
- [ ] Rename a conversation in the sidebar → title updates and persists on refresh.
- [ ] Delete a conversation in the sidebar → confirmation modal opens and deletes cleanly.

---

## 4. YouTube Tutorial Discovery
- [ ] Ask `"How do I learn React hooks?"` → after text streams, **Recommended tutorials** appears with 3 video cards (thumbnail, duration badge, title, channel, view count).
- [ ] Click a video card → opens YouTube video in a new tab.
- [ ] Ask `"hi"` or `"thanks"` → no tutorial section appears.
- [ ] Ask `"How do I learn React hooks?"` a second time → backend logs show a cache hit (quota preserved).
- [ ] Reopen an old conversation that included tutorials → video cards render from the database.

---

## 5. UI, Responsive & Error States
- [ ] Check `/login`, `/chat`, `/documents`, and `/nonexistent-route` (404 page) in both **Light** and **Dark** mode.
- [ ] Resize browser to **375px** mobile width → sidebar collapses to drawer, video cards scroll horizontally, no horizontal page overflow.
- [ ] Verify browser tab titles update per route (`Sign in · Knowly`, `Documents · Knowly`, `Chat · Knowly`, `Page not found · Knowly`) and favicon is visible.
- [ ] Send >20 requests/min to `/api/chat` → returns `429 Too Many Requests` cleanly.
