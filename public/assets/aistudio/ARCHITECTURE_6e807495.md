# IntelliData-AI Architecture

**Target file:** `docs/ARCHITECTURE.md`
**Version:** 1.0 · **Status:** Draft for approval · **Date:** 7 December 2026
**References:** `docs/SRS.md`, `docs/PRD.md`, `docs/TRD.md`, Stage 0 analysis

## 1. Overview

IntelliData-AI is a multi-user platform where LLM agents propose SQL and ETL plans and deterministic services validate and execute them. Three invariants shape every component:

- **AI proposes, services execute.** Model output is untrusted input; only the execution services open database connections or process files.
- **Fail closed.** Any validation, consent, timeout, provider or authorization failure stops before execution.
- **Owner-scoped everything.** Ownership is enforced in repositories, storage keys, workers and caches, not only in route handlers.

### 1.1 Existing vs planned

| Component                                                         | Status         | Treatment                                                               |
| ----------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------- |
| LangGraph router → SQL/ETL sub-graphs                             | Existing (PoC) | Pattern reused; rewritten with persisted state, timeouts, typed context |
| SQL phases (curate, context, generate, judge, execute, summarize) | Existing (PoC) | Phase model reused; validation and execution moved out of the graph     |
| PostgreSQL `information_schema` discovery                         | Existing (PoC) | Replaced by adapter-based discovery with snapshots                      |
| LLM SQL safety judge                                              | Existing (PoC) | Advisory only; deterministic validator is authoritative                 |
| Pandas transform via `exec()`                                     | Existing (PoC) | Removed; replaced by declarative transform IR                           |
| `pick_llm()` helper, sample DB loader                             | Existing (PoC) | Registry replaces helper; loader kept as test fixture                   |
| Everything else below                                             | Planned        | New                                                                     |

## 2. System Architecture

```mermaid
flowchart TB
    B[Browser] -->|HTTPS| P[Ingress: TLS, size limits, rate limits]
    P --> W[Next.js server]
    P --> A[FastAPI API<br/>stateless]
    W -->|/v1 JSON| A
    A --> DB[(App PostgreSQL)]
    A --> R[(Redis<br/>broker · locks · rate limits)]
    A --> S[(Object storage)]
    R --> SQ[sql-worker]
    R --> EQ[etl-worker]
    R --> DQ[discovery-worker]
    SQ & DQ -->|validated destination only| X[(External DBs<br/>PG · MySQL · MSSQL · SQLite)]
    EQ --> SB[Isolated ETL runtime]
    SQ & EQ --> G[LLM gateway]
    G -->|consent-gated| L[Approved LLM providers]
    SQ & EQ & DQ --> DB
    SQ & EQ --> S
    A --> M[Email provider]
```

Egress from API and worker networks is deny-by-default; only validated database destinations, storage, Redis, email and approved LLM endpoints are reachable.

## 3. Main Components

| Component                              | Responsibility                                                                             | Must never                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Next.js web                            | SSR for lists and history; client components for chat, uploads, confirmations, live status | Hold refresh tokens in JS-accessible storage; access databases directly |
| FastAPI API                            | Auth, CRUD, ownership checks, task creation, OpenAPI contract                              | Run SQL, ETL or model calls inline; contain business logic in routers   |
| Services layer                         | Business rules, policy checks, task lifecycle                                              | Touch external connections directly                                     |
| Engines                                | SQL validator, SQL executor, ETL executor, discovery, agent orchestrator, provider gateway | Be reachable without owner context                                      |
| Repositories                           | Owner-scoped data access                                                                   | Accept unscoped reads of user-owned tables                              |
| Adapters                               | DB dialects, storage, email, LLM providers, secrets                                        | Leak decrypted secrets outside their call                               |
| sql-worker                             | Agent run, validation, read execution, confirmed-write execution                           | Execute without a validator verdict                                     |
| etl-worker                             | Plan validation, IR execution, output validation                                           | Run LLM-generated code in-process                                       |
| discovery-worker                       | Schema snapshots, dataset profiling                                                        | Send unmasked samples to models                                         |
| Isolated ETL runtime (gated, post-MVP) | Generated-code execution only                                                              | Have network, secrets or writable root FS                               |
| App PostgreSQL                         | Users, tokens, connections, snapshots, chats, tasks, proposals, runs, audit                | Store plaintext secrets                                                 |
| Redis                                  | Queue broker, per-chat and per-connection locks, rate limits, owner-keyed cache            | Hold durable task state                                                 |
| Object storage                         | Uploads, result artifacts under owner-prefixed keys                                        | Serve without scoped, expiring access                                   |

Backend layering: **Routers → Services → Engines → Repositories → Adapters**. Engines are shared by API and workers; adapters are the only modules allowed to construct external connections or decrypt secrets.

## 4. Frontend–Backend Communication

- Versioned REST at `/v1`, JSON bodies, multipart only for upload parts, cursor pagination.
- Typed client generated from the published OpenAPI document; client validation mirrors but never replaces server validation.
- Every response carries `X-Correlation-Id`; create operations accept `Idempotency-Key`.
- Access token held in memory; refresh token in an `HttpOnly` `Secure` `SameSite=Lax` cookie refreshed via a Next.js route handler.
- Long operations return a task id immediately. Status: MVP polls `GET /v1/tasks/{id}` with backoff (1s → 3s → 10s cap); Production adds SSE at `/v1/tasks/{id}/events` with polling fallback. No WebSockets.
- Large uploads use upload sessions and numbered parts; the client never sends filesystem paths.
- Errors use one envelope: stable code, user-safe message, optional field, correlation id, retryable flag. Unauthorized access to another owner's id returns `resource.not_found`.

## 5. LangGraph Orchestration

```mermaid
flowchart LR
    E[entry] --> C[context_loader]
    C --> R{router}
    R -->|missing info| Q[clarify] -.->|user reply| R
    R -->|sql| SP[sql_planner] --> SV[sql_validator*] --> RV[review]
    R -->|etl| EP[etl_planner] --> EV[etl_validator*] --> RV
    R -->|schema| SH[schema_helper] --> RS[respond]
    R -->|unsupported| U[unsupported] --> RS
    RV -->|read / etl| X[execute via task service]
    RV -->|write| CF[await confirmation]
    X --> RS
```

`*` = deterministic service, no model call. The graph never opens a connection or runs a transform; execution nodes hand off to the task service.

| Node                              | Model?          | Output                                                                                                         |
| --------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------- |
| `context_loader`                  | No              | Trimmed bundle: user policy, connection metadata (no secrets), selected schema objects, recent turns + summary |
| `router`                          | Yes, structured | Intent, confidence, missing fields                                                                             |
| `clarify`                         | Yes             | One focused question; task waits                                                                               |
| `sql_planner` / `etl_planner`     | Yes             | Candidate SQL / transform IR                                                                                   |
| `sql_validator` / `etl_validator` | No              | Authoritative verdict, targets, risk                                                                           |
| `review`                          | Yes             | Plain-language explanation or confirmation text                                                                |
| `respond`                         | Yes             | Final message from result metadata                                                                             |

Reliability controls:

- Per-node timeouts; expiry fails the step with no downstream execution.
- Bounded retries for transient errors only; before retrying, `query_runs`/`etl_runs` are checked so a committed effect is never repeated.
- Checkpointer persists state per node into `agent_runs`; interrupted tasks resume from the last safe checkpoint or fail explicitly.
- `cancel_requested_at` checked before every node and before execution; late provider responses are discarded.
- Redis lock per `chat_id` serialises agent runs on one active connection.
- Prompts versioned as `name@version`; graph and prompt versions recorded per call.

## 6. Data Source Flows

### 6.1 Database connection and discovery

```mermaid
sequenceDiagram
    participant U as User
    participant A as API
    participant N as Destination policy
    participant D as discovery-worker
    participant X as External DB
    U->>A: POST /connections (structured fields)
    A->>N: resolve host, reject loopback/private/metadata, pin address
    N-->>A: allowed or policy.destination_blocked
    A->>X: adapter test (timeout)
    A->>A: envelope-encrypt secret, store metadata + secret_ref
    U->>A: PUT /chats/{id}/active-connection
    A->>D: enqueue discovery
    D->>X: discover schemas, tables, columns, keys
    D->>A: write schema_snapshots (versioned)
```

- Destination validation reruns on every retry and every later use; network egress rules form the second barrier.
- Secrets are decrypted only inside the adapter in worker memory, never in agent state.
- One `active_connection_id` per chat; changes are explicit and recorded as a system message.
- SQLite connections reference a file in owner-isolated storage by id only.

### 6.2 File upload and profiling

1. Client opens an upload session (name, size, type); server checks quota and limit, returns chunk size.
2. Parts uploaded and acknowledged; interrupted uploads resume from the last part.
3. Server assembles, checksums and validates: extension, sniffed type, structural parse, encrypted/malformed rejection. Failed assembly expires parts.
4. Stored at `tenant/{owner_id}/files/{file_id}/{generated_name}`.
5. discovery-worker profiles via streaming readers (CSV sniffing, JSON record arrays, Excel using the approved MVP single-sheet behavior): columns, inferred types, nulls, header issues, 100-row preview. Worksheet selection is a Production capability (FR-031). Sample masking policy matches database samples.

## 7. Execution Flows

### 7.1 SQL

```mermaid
flowchart LR
    Q[question] --> CX[schema context selection] --> GEN[LLM generation]
    GEN --> V[deterministic validator<br/>sqlglot AST]
    V -->|reject| F[fail, no DB contact]
    V -->|SELECT| RO[read-only role<br/>row limit · timeout] --> RES[bounded preview<br/>+ artifact if large]
    V -->|INSERT/UPDATE/DELETE| PV[affected-row preview] --> PR[proposal: sql_hash,<br/>snapshot version, expiry]
    PR --> CF{user confirms<br/>exact hash}
    CF -->|reject / expire| F
    CF -->|confirm| RC[re-validate: owner, expiry,<br/>hash, connection, snapshot]
    RC --> TX[transaction + idempotency key] --> OUT[commit or rollback<br/>+ audit]
```

Validator checks on the parsed AST: single statement; permitted type; DDL/admin rejected; every object resolves against the current snapshot; row limit injected or capped; `UPDATE`/`DELETE` without `WHERE` rejected by default; dangerous functions denylisted; comments stripped and re-parsed; dialect verified. LLM review runs after and cannot override a deterministic rejection.

### 7.2 ETL

1. `etl_planner` emits a declarative IR (`select`, `rename`, `cast`, `filter`, `sort`, `deduplicate`, `join`, `group_by`, `derive`, `fillna`, `limit`), not code.
2. `etl_validator` checks typed schemas, column references against the profile and the restricted expression grammar (no attribute access, imports or non-allowlisted calls).
3. The IR is persisted with `plan_hash`; trusted platform code maps it to dataframe operations.
4. etl-worker streams or chunks inputs above the memory budget; large joins/group-bys spill to bounded temp storage or fail with a clear limit error.
5. Output is written to a temporary location, validated (readability, expected columns, row count), then promoted to `result_artifacts`. Partial output is never promoted.
6. Gated generated-code path (post-MVP, feature-flagged): separate container/microVM, no network, no env or secrets, read-only input mount, writable temp mount, CPU/memory/process/wall-clock limits, restricted imports, static scan, stored code hash.

## 8. Authentication and Tenant Isolation

| Concern              | Design                                                                                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Passwords            | Argon2id; never logged                                                                                                                                                       |
| Access token         | Short-lived signed JWT; claims limited to subject, role, status, token id, issuer, audience, expiry; `kid` rotation with overlap window                                      |
| Refresh token        | Opaque, hashed, rotated per use, grouped in families; reuse revokes the family                                                                                               |
| Verification / reset | Single-use, hashed, purpose-scoped, time-limited; reset revokes all refresh tokens                                                                                           |
| Enumeration          | Uniform responses and timing for login, resend and reset                                                                                                                     |
| Rate limits          | Per-identifier and per-IP on auth, verification, reset, connection test, upload and agent endpoints                                                                          |
| Authorization        | One FastAPI dependency verifies token and user status on every protected route; role checks for admin; ownership checks along the full resource chain (chat → task → result) |

Isolation boundaries:

- **Database:** every user-owned resource is scoped directly by `owner_id` or through a fixed ownership chain; repositories enforce the applicable scope. Append-only tables (`audit_events`, `task_events`, `query_runs`) are written by a role without `UPDATE`/`DELETE`.
- **Storage:** owner-prefixed keys; access only via server-issued expiring scoped URLs or authenticated streaming.
- **Workers:** payloads carry owner context and re-verify ownership before touching resources.
- **ETL runtime:** per-job container with only that job's input mounted.
- **Cache:** keys include owner id.
- **Admins:** no ordinary route exposes user data or credentials; support access is a separate, audited path.
- MVP treats the user as the tenant; a workspace concept is reserved in the model (TRD OTD-15).

## 9. External Integrations

| Integration        | Access path                                                      | Controls                                                                                                                                                                                     |
| ------------------ | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| External databases | Adapter per dialect (PG, MySQL, MSSQL, SQLite) from workers only | Destination policy, pinned resolution, read-only vs write roles, statement timeouts, capped pools, sanitised driver errors                                                                   |
| LLM providers      | Single gateway; no direct SDK calls elsewhere                    | Registry of enabled models per task class; consent gate; data-classification-aware fallback; timeouts, bounded retries, circuit breaker; keys by secret reference; metadata-only `llm_calls` |
| Object storage     | Storage adapter                                                  | Owner prefixes, checksums, retention expiry, scoped links                                                                                                                                    |
| Email              | Transactional provider via abstraction                           | Verification and reset only; tokens hashed at rest                                                                                                                                           |
| Secret store / KMS | Secrets adapter                                                  | Envelope encryption; master key rotation re-wraps data keys                                                                                                                                  |
| Telemetry          | OpenTelemetry + structured JSON logs                             | Redaction filter; SQL logged as hash + type; prompts excluded                                                                                                                                |

Model selection: task class + data classification + user policy → enabled, capable candidates → consent filter → cost/latency policy → primary + ordered fallbacks. No compliant fallback means safe failure with no transmission.

## 10. Key Decisions and Security Boundaries

| Decision                                                          | Rationale                                                   | Rules out                                   |
| ----------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------- |
| Deterministic AST validation is authoritative; LLM judge advisory | PoC judge was the only gate; a model can be manipulated     | Any model override of a rejection           |
| Declarative transform IR instead of generated code                | PoC `exec()` gave filesystem, network and secret access     | In-process generated Python                 |
| Execution only in workers, never in the graph or API              | Separates proposal from action; keeps web workers unblocked | Agents holding credentials                  |
| Envelope encryption, decrypt only in adapters                     | Limits secret exposure to one code path                     | Secrets in state, prompts, logs, responses  |
| Owner scope in repositories                                       | Leaked ids cannot cross tenants                             | Route-only authorization                    |
| Confirmation bound to `sql_hash` + snapshot version + expiry      | Prevents stale or altered writes                            | Confirming a different statement than shown |
| Idempotency key per proposal and per create request               | Retries cannot double-apply                                 | Duplicate writes after worker restart       |
| Consent gate inside the LLM gateway                               | One enforcement point for external data transfer            | Unconsented transmission from any module    |
| Deny-by-default egress plus app-level destination policy          | Two independent SSRF barriers                               | Metadata and private-range reachability     |
| Feature flags for writes, generated code and SSE                  | Enable per environment after controls are proven            | Accidental exposure of post-MVP paths       |

Trust boundaries, inside to outside:

1. **Secrets zone:** KMS, secret store, adapter decrypt calls.
2. **Execution zone:** workers, app DB, Redis, storage; owner context mandatory.
3. **Untrusted content zone:** LLM outputs, uploaded files, external DB data; parsed and schema-validated before use.
4. **Isolated runtime:** generated code; no network, no secrets, no shared filesystem.
5. **External zone:** browsers, LLM providers, user databases, email; reached only through ingress or gated adapters.

## 11. Open Items

Delivery-critical decisions tracked in TRD §16: Phase-0 gate items OTD-01 (four adapters), OTD-03 (Celery + Redis), OTD-04 (PostgreSQL checkpointer) and OTD-15 (user-scoped tenancy) are resolved in TRD §16–§17; remaining open items include SQL Server driver (OTD-02), sandbox runtime (OTD-05), affected-row preview strategy (OTD-06), large-input engine (OTD-07), private connectivity (OTD-10), SSE default (OTD-13) and export limits (OTD-14).

## 12. Document Report

- **File:** `docs/ARCHITECTURE.md`
- **Approximate length:** 235 lines
- **Summary:** Defines the deployed topology, the Routers → Services → Engines → Repositories → Adapters layering, component responsibilities with explicit prohibitions, the `/v1` API and task-status contract, the LangGraph node graph with reliability controls, connection/discovery and upload/profiling flows, SQL and ETL execution pipelines, authentication and five isolation boundaries, external integration controls, ten key decisions with their rationale and trust-boundary ordering. Four Mermaid diagrams: system topology, agent graph, connection sequence and SQL execution flow. Existing PoC components are listed separately from planned ones in §1.1; no requirements from the SRS, PRD or TRD are restated.
- **No other files or source code were changed.**
