# AnswerOS

Document Q&A system with two **separate** pipelines:

| Pipeline | Purpose | Entry |
|----------|---------|--------|
| **A — Ingestion** | Put documents into the vector index | `POST /documents/upload` |
| **B — Retrieval** | Answer questions from that index | `POST /chat` |

They share Pinecone and local MiniLM embeddings (all-MiniLM-L6-v2 via Transformers.js — no Hugging Face Inference API). They do **not** share request flow, Kafka, or Multer.

---

## How `server.js` boots

```text
dotenv
  → create Express app
  → JSON / urlencoded parsers (50mb)
  → CORS
  → GET /  (health)
  → connectDB() warm start
  → DB-ready middleware on every API route
  → if KAFKA_BROKERS set → startWorker() in background
  → mount routes:
        /auth
        /conversations
        /documents   ← ingestion only
        /chat        ← retrieval only
  → listen on PORT (default 8080)
```

Important detail from `server.js`:

- The **API process** and the **RAG worker** can run in the same Node process.
- Worker starts only when `KAFKA_BROKERS` exists.
- You can also run the worker alone with `npm run worker` (`workers/ragWorker.js`).

```mermaid
flowchart LR
  SJ[server.js] --> AUTH["/auth"]
  SJ --> CONV["/conversations"]
  SJ --> DOC["/documents<br/>INGESTION"]
  SJ --> CHAT["/chat<br/>RETRIEVAL"]
  SJ -.->|if KAFKA_BROKERS| WK[ragWorker]
```

---

# Pipeline A — Ingestion

**Goal:** Admin file → Cloudinary blob → Kafka job → worker chunks/embeds → Pinecone vectors.

**This pipeline does not answer questions.** Chat is Pipeline B.

```text
Browser (admin)
   │  multipart/form-data + Bearer JWT
   ▼
POST /documents/upload
   │
   ├─ 1. authenticate          (JWT)
   ├─ 2. authorize("admin")    (role gate)
   ├─ 3. Multer                (file → RAM buffer)
   ├─ 4. documentController    (Cloudinary + Kafka)
   └─ 5. 202 Accepted          (indexing is async)

Meanwhile / later:

Kafka topic "docs.uploaded"
   │
   ▼
ragWorker.processJob
   ├─ download from Cloudinary
   ├─ extract text (TXT / DOCX)
   ├─ chunk (500 / overlap 50)
   ├─ embed (local MiniLM, 384-d)
   └─ upsert Pinecone
```

```mermaid
flowchart TD
  A[Admin uploads TXT/DOCX] --> B[JWT authenticate]
  B --> C[authorize admin]
  C --> D[Multer memoryStorage]
  D --> E[req.file.buffer in RAM]
  E --> F[Cloudinary upload_stream]
  F --> G[Build job JSON]
  G --> H[Kafka produce docs.uploaded]
  H --> I[HTTP 202 to client]
  H --> J[ragWorker consume]
  J --> K[Download Cloudinary URL]
  K --> L[mammoth or utf-8]
  L --> M[RecursiveCharacterTextSplitter]
  M --> N[Local MiniLM embeddings]
  N --> O[Pinecone addDocuments]
```

---

## A1. Route chain (`documentRoutes.js`)

```text
POST /documents/upload
  → authenticate
  → authorize("admin")
  → normalizeUploadedFile   ← Multer lives here
  → upload                  ← documentController
```

Only admins can ingest. Common users cannot hit this route.

---

## A2. Multer flow (detail)

**File:** `middlewares/uploadMiddleware.js` + `routes/documentRoutes.js`

Multer is **only** used on ingestion. Retrieval/chat never touches Multer.

### What Multer is doing

| Setting | Value | Why |
|---------|-------|-----|
| Storage | `multer.memoryStorage()` | Keep file in RAM as `Buffer` (no disk write) |
| Size limit | `25 * 1024 * 1024` (25 MB) | Reject oversized uploads |
| Fields | `doc` **or** `file` (max 1 each) | Frontend may use either field name |

### Exact middleware path

```text
1. Incoming request is multipart/form-data
2. flexibleUpload = uploadMiddleware.fields([
     { name: "doc",  maxCount: 1 },
     { name: "file", maxCount: 1 }
   ])
3. Multer parses parts → fills req.files = { doc?: [...], file?: [...] }
4. normalizeUploadedFile picks one file:
     req.file = req.files.doc[0]  OR  req.files.file[0]  OR  null
5. Controller reads:
     req.file.buffer       ← raw bytes
     req.file.originalname
     req.file.mimetype
     req.file.size
```

### After Multer

```text
RAM buffer  ──uploadBuffer()──►  Cloudinary
                 │
                 └── NOT written to local disk
                 └── NOT sent to Pinecone yet
                 └── NOT parsed in the API request
```

The API process stops at “store blob + queue job”. Parsing/chunking is the worker’s job.

---

## A3. Cloudinary step (`documentController` + `config/cloudinary.js`)

| Step | What happens |
|------|----------------|
| 1 | Validate `req.file` exists → else `400` |
| 2 | `uploadBuffer(req.file.buffer, { folder, resource_type: "auto" })` |
| 3 | Cloudinary `upload_stream` pipes the buffer |
| 4 | Receive `secure_url` + `public_id` |

Folder defaults to `FOLDER_NAME` env or `"Embedding"`.

---

## A4. Kafka produce step (`config/kafka.js`)

### Job payload published to Kafka

```json
{
  "docId": "doc_1730…_abc",
  "tenantId": "default",
  "cloudinaryUrl": "https://res.cloudinary.com/…",
  "publicId": "Embedding/…",
  "mimetype": "application/pdf"
}
```

- `docId` = body `docId` or auto `doc_<timestamp>_<random>`
- `tenantId` = body `tenantId` or `"default"`

### How produce works

| Piece | Detail |
|-------|--------|
| Client | KafkaJS `new Kafka({ clientId, brokers, ssl, sasl })` |
| Brokers | `KAFKA_BROKERS` comma-split (fallback `localhost:9092`) |
| Topic | `KAFKA_TOPIC` or `"docs.uploaded"` |
| Message key | `payload.docId` (same doc always maps to same partition key) |
| Message value | `JSON.stringify(payload)` |
| Auth | Optional SASL (`KAFKA_SASL_*`) + SSL / CA cert |
| Producer | Lazy singleton via `getProducer()` → `connect()` once |

```text
produceDocUploadedMessage(job)
  → getProducer()
  → producer.send({
       topic: "docs.uploaded",
       messages: [{ key: docId, value: JSON }]
     })
```

### HTTP response after Kafka send

```http
202 Accepted
{
  "ok": true,
  "message": "Document uploaded to Cloudinary and queued in Kafka for processing.",
  "job": { …same payload… }
}
```

Client is done. Indexing is **not** finished yet.

---

## A5. Kafka consume + worker (`workers/ragWorker.js`)

### How the consumer starts

From `server.js` (same process) **or** `npm run worker`:

```text
startWorker()
  → kafka.consumer({ groupId: KAFKA_GROUP_ID || "rag-worker-group" })
  → connect()
  → subscribe({ topic: docs.uploaded, fromBeginning: true })
  → run({ eachMessage })
```

### `eachMessage` loop

```text
1. Read message.value as string
2. JSON.parse → job object
3. await processJob(job)
4. On error: log and continue (no DLQ / no Mongo status)
```

### `processJob` — each step

| # | Function / action | What it does |
|---|-------------------|--------------|
| 1 | `downloadFile(cloudinaryUrl)` | HTTP `fetch` the Cloudinary URL → `Buffer` |
| 2 | `extractText(buffer, mimetype)` | DOCX → `mammoth`; TXT → UTF-8 string |
| 3 | Empty check | If no text → log error and **return** (nothing indexed) |
| 4 | `RecursiveCharacterTextSplitter` | `chunkSize: 500`, `chunkOverlap: 50` |
| 5 | Attach metadata to every chunk | `{ docId, tenantId, source, publicId }` |
| 6 | `getVectorStore()` | Local MiniLM embeddings + Pinecone index wrapper |
| 7 | `store.addDocuments(chunks)` | Embed each chunk → upsert vectors into Pinecone |

### Chunk metadata written into Pinecone

```js
{
  docId,
  tenantId: tenantId || "default",
  source: cloudinaryUrl,
  publicId: publicId || ""
}
```

### Ingestion end state

| Stored | Where |
|--------|--------|
| Original file | Cloudinary |
| Job was queued | Kafka (consumed) |
| Searchable text chunks + vectors | Pinecone |
| Upload “status” in Mongo | **Not stored** (no Document model) |

---

## A6. Why Kafka is here (throughput + queue)

Kafka is **not** used in chat/retrieval. It only sits between **upload accept** and **heavy RAG work**.

**Kafka = a durable queue.** Each upload becomes one message on `docs.uploaded`. Many uploads = many messages waiting in order. The ragWorker drains that queue later (one job at a time per worker). The HTTP request never does chunking.

### What happens today (with Kafka)

```text
1. Admin hits POST /documents/upload with a TXT/DOCX.
2. Multer puts the file in RAM (req.file.buffer).
3. API uploads that buffer to Cloudinary → gets a URL.
4. API builds a small job: { docId, cloudinaryUrl, mimetype, … }.
5. That job is produced to Kafka topic docs.uploaded  ← queued here
6. API returns 202 right away. Request is done. Browser is free.
7. Later, ragWorker consumes that message from Kafka.
8. Worker downloads the file from the Cloudinary URL.
9. Worker extracts text (mammoth for DOCX, UTF-8 for TXT).
10. Worker chunks it (500 chars, 50 overlap).
11. Worker embeds chunks with local MiniLM and writes them to Pinecone.
```

Short path:

```text
request → Kafka (tiny job queued) → worker → download → parse → chunk → embed → Pinecone
```

Kafka sits between step 5 and 7. Heavy chunking **never** runs inside the HTTP request.

#### Queue behavior (important)

```text
1000 uploads  →  1000 separate Kafka messages on docs.uploaded
                      │
                      │  (queue holds them all)
                      ▼
                 ragWorker
                      │
                      ├─ process msg 1 fully
                      ├─ process msg 2 fully
                      └─ … until queue is empty
```

- Kafka does **not** send “all 1000 at once” as one call.
- It **queues** every job; the worker pulls them **one by one**.
- If the worker is busy or briefly down, jobs **stay in the queue** until consumed.

### How that same request would fail without Kafka

Without Kafka you’d do chunking **inside** the upload handler:

```text
upload → Cloudinary → download/parse → chunk → embed → Pinecone → then respond 200
```

That breaks under real use:

| Failure | Why |
|---------|-----|
| **Timeouts** | One big PDF can take tens of seconds; proxies/clients give up. |
| **API blocked** | Node is busy embedding; other uploads/chat slow or hang. |
| **Memory spike** | Many concurrent uploads = many PDFs + chunks in RAM at once → OOM. |
| **No buffer** | If local embeddings or Pinecone is slow/down, the **upload itself** fails. User must retry the whole file. |
| **Burst death** | 100 or 10k PDFs at once = 100/10k full pipelines in the API. Server melts; most requests 500/timeout. |

With Kafka, the API only needs Cloudinary + a produce. Chunking load is **queued** and drained by workers. If the worker dies mid-job, the message can still be retried from the topic; the user’s upload already succeeded with `202`.

### Fast path vs slow path

```text
FAST PATH (API request)          SLOW PATH (worker drains queue)
─────────────────────────        ────────────────────────────────
Multer → Cloudinary              consume next queued job
produce tiny JSON to Kafka       download / parse / chunk / embed / index
return 202 immediately           …
```

Kafka’s role = **durable job queue + shock absorber**:

| Role | How it helps here |
|------|-------------------|
| **Queue** | Every upload is one message; backlog waits on the topic until workers catch up. |
| **Decouple** | Upload API only needs Cloudinary + a small produce. Indexing is someone else’s job. |
| **Buffer** | If workers are busy or down, messages wait on the topic instead of failing the HTTP call. |
| **Throughput on accept** | Many uploads can succeed in parallel; work is drained later at worker speed. |
| **Retry / replay** | Messages stay until a consumer in the group commits (and `fromBeginning` helps catch up on new consumer start). |
| **Scale workers** | Add more `npm run worker` processes in the **same** `KAFKA_GROUP_ID`; Kafka splits partitions across them. |

```mermaid
flowchart LR
  U1[PDF 1] --> API
  U2[PDF 2] --> API
  U3[PDF … N] --> API
  API -->|202 fast| Client
  API -->|JSON jobs queued| T[(Kafka topic<br/>docs.uploaded queue)]
  T --> W1[Worker 1 one-by-one]
  T --> W2[Worker 2 one-by-one]
  T --> Wn[Worker N]
  W1 --> PC[(Pinecone)]
  W2 --> PC
  Wn --> PC
```

Chat never waits on this queue. Users only see a doc in answers **after** a worker has finished indexing it.

---

## A7. What happens if ~10,000 PDFs upload at once

Think in **two rates**, not one:

| Rate | What limits it | With Kafka |
|------|----------------|------------|
| **Accept rate** | API + Multer + Cloudinary + Kafka produce | Can take thousands of uploads; each returns `202` once the blob + message are stored |
| **Index rate** | Workers + local MiniLM embed + Pinecone | Much slower; queue depth grows, then drains |

### Timeline for a 10k burst

```text
t=0        10,000 POSTs hit /documents/upload
t=seconds  Most get 202 (assuming API/Cloudinary/Kafka hold up)
           Topic docs.uploaded now holds ~10,000 messages

t=ongoing  Workers pull jobs one-by-one (per consumer)
           Each job: download → parse → chunk → embed → Pinecone

t=later    Queue depth → 0 when workers finish the backlog
           Only then are all 10k searchable in chat
```

### What *this* codebase does today

| Behavior | Reality in AnswerOS |
|----------|---------------------|
| API | Fire-and-forget `202` — good for burst accept |
| Worker concurrency | `eachMessage` → `await processJob` — **one job at a time per consumer** |
| Default topology | Often **1** worker (started inside `server.js`) |
| Partitions | Throughput across workers needs **multiple topic partitions** + multiple consumers in `rag-worker-group` |
| Backpressure | Kafka holds the 10k jobs; CPU/embed time or Pinecone limits may slow or error individual jobs (logged, no DLQ) |
| User-visible readiness | No Mongo “indexed” flag — chat may miss a doc until its worker job completes |

### Rough capacity intuition

If one worker averages **~30–60s per PDF** (parse + embed), then:

```text
1 worker  ≈ 1–2 docs/min  →  10,000 docs ≈ days
10 workers (10 partitions) ≈ 10–20 docs/min → hours
```

Exact time depends on document size, chunk count, local embed CPU time, and Pinecone upsert latency.

### How to actually survive 10k

1. Keep Kafka as the buffer (already designed this way).  
2. Raise `docs.uploaded` **partition count**.  
3. Run **many** worker processes with the same `KAFKA_GROUP_ID`.  
4. Watch Cloudinary / host CPU / Pinecone quotas (they become the real ceiling).  
5. Optionally add job status in Mongo + retries/DLQ (not implemented yet).

**Bottom line:** Kafka lets you **accept** 10k uploads in one go without tying them to indexing. It does **not** magically index 10k instantly — workers (scaled horizontally) drain the queue over time. Chat is unaffected by the queue except that answers only include docs already indexed.

---

## A8. Ingestion checklist (one screen)

```text
[1] JWT admin OK
[2] Multer → req.file.buffer (RAM, ≤25MB)
[3] Cloudinary ← buffer  → secure_url
[4] Kafka produce key=docId topic=docs.uploaded
[5] Respond 202
[6] Worker consume
[7] Download URL
[8] Extract text
[9] Chunk 500 / 50
[10] Local MiniLM embed (384-d)
[11] Pinecone upsert
```

---

# Pipeline B — Retrieval

**Goal:** User question → find relevant chunks → Groq answers with citations.

**This pipeline does not upload files.** No Multer. No Kafka. No Cloudinary write.

```text
Browser (user)
   │  JSON + Bearer JWT
   ▼
POST /chat
   │
   ├─ authenticate
   ├─ chatController.chat
   │     ├─ conversation create / reuse (Mongo)
   │     ├─ save user Message
   │     ├─ analyzeQuery → keywords
   │     ├─ Pinecone similaritySearch(k=8)
   │     ├─ hybridRerank → top 3
   │     ├─ build cited context
   │     ├─ load last 6 messages
   │     ├─ Groq invoke
   │     └─ save AI Message + analytics
   └─ JSON answer + citations
```

```mermaid
flowchart TD
  U[User question] --> A[JWT authenticate]
  A --> B[Resolve / create Conversation]
  B --> C[Save user Message]
  C --> D[analyzeQuery keywords]
  D --> E[Pinecone similaritySearch k=8]
  E --> F{Any hits?}
  F -->|No| G[Fixed 'no documents' reply]
  F -->|Yes| H[hybridRerank top 3]
  H --> I[DocumentAnalytics ++]
  I --> J[constructContextWithCitations]
  J --> K[Load last 6 Messages]
  K --> L[Groq ChatGroq]
  L --> M[Save AI Message + daily analytics]
  M --> N[Return answer + citations]
  G --> M
```

---

## B1. Route chain (`chatRoutes.js`)

```text
POST /chat
  → authenticate
  → chat
```

Any authenticated role (`common` or `admin`) can ask. No Multer, no Kafka.

---

## B2. Conversation + message persistence (Mongo)

| Step | What |
|------|------|
| If `conversationId` sent | Load it; 404 if missing; 403 if another user’s; block if not `active` |
| If no `conversationId` | Create `{ status: "active" }` and bump `AnalyticsDaily.totalConversations` |
| Always | `Message.create({ senderType: "user", content })` |

Conversation status machine (separate from ingestion):

```text
active → resolved | unresolved
```

---

## B3. Query understanding

`analyzeQuery(message)`:

1. Trim + strip punctuation  
2. Split on whitespace  
3. Keep tokens with length `> 2`  
4. Return `{ rawQuery, keywords }`

---

## B4. Vector search

```text
getVectorStore()
  → Local MiniLM embeddings (same model as ingest)
  → PineconeStore.fromExistingIndex
  → similaritySearch(message, 8, filter)
```

- `k = 8` nearest chunks  
- `buildFilter(user)` currently returns `undefined` (single-tenant; no metadata filter)  
- Query embedding is done inside LangChain/Pinecone — no separate embed call in app code

---

## B5. Hybrid rerank (top 3)

For each of the 8 vector hits:

```text
vectorScore  = 1 / rank          (rank 1 → 1.0, rank 2 → 0.5, …)
keywordScore = (# keywords found in chunk) / (# keywords)
hybridScore  = 0.6 * vectorScore + 0.4 * keywordScore
```

Sort by `hybridScore` desc → keep **top 3**.

Also upserts `DocumentAnalytics` per cited `docId` (`totalQueries++`).

---

## B6. Context + LLM

`constructContextWithCitations`:

```text
Citation [1] (Source: <cloudinary url>):
<chunk text>

---

Citation [2] …
```

Then Groq (`openai/gpt-oss-120b`, `temperature: 0`) gets:

1. **System** — role + instructions + document context (answer only from context; cite `[1]/[2]/[3]`)  
2. **History** — last 6 prior messages as Human/AI  
3. **User** — current question  

Reply is saved as `Message` with:

```js
rag: {
  confidence,      // top hybridScore
  citations,       // [{ citationId, docId, source, score }]
  retrievalLatencyMs,
  inputTokens, outputTokens, cost   // estimates
}
```

---

## B7. Retrieval checklist (one screen)

```text
[1] JWT OK
[2] Conversation active / created
[3] Save user message
[4] Keywords from question
[5] Pinecone top-8
[6] Hybrid rerank → top-3
[7] Build [1][2][3] context
[8] Attach last 6 turns
[9] Groq generate
[10] Save AI message + analytics
[11] Return { answer, citations, conversationId, rag }
```

---

# Side-by-side (do not mix these)

| | **A Ingestion** | **B Retrieval** |
|--|-----------------|-----------------|
| HTTP | `POST /documents/upload` | `POST /chat` |
| Auth | Admin only | Any authenticated user |
| Multer | **Yes** (memory, 25 MB) | **No** |
| Kafka | **Yes** (produce + consume) | **No** |
| Cloudinary | Upload + later download | Read URL only via citation metadata |
| Pinecone | `addDocuments` (write) | `similaritySearch` (read) |
| Local MiniLM | Embed chunks | Embed query (inside search) |
| Groq | Not used | Generate answer |
| Mongo | Not for doc status | Conversations, messages, analytics |
| Response | `202` job queued | `200` answer + citations |

---

# Shared AI config (`config/rag.js`)

Used by **both** pipelines, different methods:

| Helper | Used by | Does |
|--------|---------|------|
| `getLocalEmbeddings()` | Worker (A), search (B) | Local `all-MiniLM-L6-v2` (Transformers.js) → 384-d vectors |
| `getVectorStore()` | Worker (A), chat (B) | Pinecone index + embeddings binder |
| `getChatModel()` | Chat (B) only | `ChatGroq` model `openai/gpt-oss-120b` |

Pinecone index dimension **must be 384**. No Hugging Face Inference API key is required for embeddings.

---

# Repo files by pipeline

### Ingestion only

| File | Role |
|------|------|
| `routes/documentRoutes.js` | Admin route + Multer normalize |
| `middlewares/uploadMiddleware.js` | Multer memory storage |
| `controllers/documentController.js` | Cloudinary upload + Kafka produce + 202 |
| `config/cloudinary.js` | `uploadBuffer` |
| `config/kafka.js` | Producer + topic helpers |
| `workers/ragWorker.js` | Consumer + parse/chunk/embed/index |

### Retrieval only

| File | Role |
|------|------|
| `routes/chatRoutes.js` | Authenticated chat route |
| `controllers/chatController.js` | Search, rerank, prompt, Groq, citations |
| `models/Conversation.js` / `Message.js` | Chat persistence |
| `models/DocumentAnalytics.js` | Query / failure scores |
| `models/AnalyticsDaily.js` | Daily counters |

### Shared / boot

| File | Role |
|------|------|
| `server.js` | Express boot, DB gate, optional worker start, route mounts |
| `config/rag.js` | Embeddings + Pinecone + Groq factories |
| `config/db.js` | Mongo connect |
| `middlewares/authMiddleware.js` | JWT + role checks |

---

# Run

```bash
# Backend
cd AnswerOS-backend
cp .env.example .env   # fill keys
npm install
npm start              # API + worker if KAFKA_BROKERS is set
# npm run worker       # worker-only process

# Frontend
cd AnswerOS-Frontend
npm install
npm run dev
```

### Env that each pipeline needs

**Ingestion:** `CLOUD_*` / `API_KEY` / `API_SECRET` / `FOLDER_NAME`, full `KAFKA_*`, `PINECONE_*`, `JWT_SECRET`

**Retrieval:** `PINECONE_*`, `GROQ_API_KEY`, `MONGODB_URI`, `JWT_SECRET`

Embeddings run locally (`Xenova/all-MiniLM-L6-v2` via `@huggingface/transformers`). Optional: `LOCAL_EMBEDDING_MODEL` to override the model id.
