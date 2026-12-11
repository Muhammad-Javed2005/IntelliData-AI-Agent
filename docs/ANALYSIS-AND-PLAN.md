# IntelliData-AI — Documentation Cross-Analysis, Traceability & Implementation Checklist

**Prepared:** 2026-12-11  
**Source Documents Analyzed:**
1. `docs/SRS.md` (v1.0)
2. `docs/PRD.md` (v1.0)
3. `docs/TRD.md` (v1.0)
4. `docs/ARCHITECTURE.md` (v1.0)
5. `docs/IMPLEMENTATION-PLAN.md` (v1.0)
6. `docs/DESIGN.md` (v2.0)

---

## 1. Cross-Document Analysis Report

### 1.1 Contradictions & Conflicts Identified

1. **Chat Source Binding (DB Connection Only vs. Connection OR Dataset)**
   - **SRS FR-022 & PRD §14 Rule 1:** "Each chat session shall have no more than one active database connection at a time." `chat_sessions` in TRD §5.1 only defines `active_connection_id`.
   - **PRD §7 Step 5, §13.5, DESIGN §10.2 & PRD §20:** Explicitly allow selecting either a database connection OR an uploaded dataset as the active source in the chat workspace (`Select a connection or dataset to begin`), and note this as an unresolved conflict in PRD §20 and TRD §5.1.
   - **Resolution Strategy:** Support `active_connection_id` AND `active_dataset_id` (mutually exclusive active source or distinct source selector) in `chat_sessions` so both SQL and ETL workflows function seamlessly from chat while enforcing at most one active DB connection per chat (FR-022).

2. **MVP vs. Production Scope Boundaries Across Docs**
   - **SRS §4.12 & IMPLEMENTATION-PLAN:** `sql_writes` (`FR-054`, `FR-056`, `FR-065–070`, `FR-072`), Admin Console (`FR-095–099`, `FR-119`), Excel worksheet selection (`FR-031`), Excel output (`FR-081`), Task cancellation (`FR-089`), and SSE (`OTD-13`) are marked **Production** (Phase 12), with MVP read-only (`sql_writes=false`).
   - **DESIGN.md v2.0:** Specifies complete UI screens for Admin (`/admin`), Write Confirmation Dialog (§13.3), Task Cancellation (§15.2), and Profile Settings (`FR-011`, Production).
   - **Resolution Strategy:** Implement phases 0–11 in exact order (keeping `sql_writes` feature-flagged off by default in MVP until Phase 12, then enabling and verifying Phase 12 Production capabilities in sequence), ensuring all UI routes exist and reflect feature-flag / backend availability honestly.

3. **Typography Conflict (DESIGN.md vs. Frontend Engineering Standards)**
   - **DESIGN.md §3.3:** Specifies `Inter` for body/headings and `JetBrains Mono` for SQL/code.
   - **Frontend Design Constitution:** Prohibits `Inter` as a generic default and recommends `Plus Jakarta Sans` / `DM Sans` paired with `JetBrains Mono`.
   - **Resolution Strategy:** Use `Plus Jakarta Sans` + `DM Sans` for UI headings/body and `JetBrains Mono` for SQL, identifiers, code, and tabular metrics, preserving exact sizing, weights, and line heights from DESIGN §3.3.

4. **Authentication Cookie Policy in Cross-Origin iFrame Preview**
   - **TRD §3.1 & ARCHITECTURE §4:** Specify `HttpOnly; Secure; SameSite=Lax` for refresh cookies.
   - **Runtime Environment (`iframe`):** `SameSite=Lax` can be blocked in third-party iframe previews; `SameSite=None; Secure; HttpOnly; Partitioned` with Origin/custom-header CSRF validation provides equivalent or stronger security while functioning inside iframes.

5. **Runtime Stack Adaptation (Target Enterprise Stack vs. AI Studio Node/Express/Vite Sandbox)**
   - **TRD / ARCHITECTURE / IMPLEMENTATION-PLAN:** Target Python 3.12 (FastAPI, SQLAlchemy, Alembic, Celery, LangGraph), PostgreSQL, Redis, MinIO, Next.js App Router, and Docker Compose.
   - **AI Studio Sandbox Environment:** Runs a single Node.js 22 + Express (`server.ts`) + Vite + React 19 SPA process on port 3000 without Docker, PostgreSQL, Redis, or Celery daemons.
   - **Resolution Strategy:** Implement the **complete architecture, layering, 25-table relational schema, `/v1` OpenAPI-style REST contract, security controls, SSRF engine, AST SQL validator, declarative ETL IR engine, persistent checkpointed agent orchestrator (via `@google/genai`), and full React UI** directly on the native Node.js 22 (`node:sqlite`, `pg`, `mysql2`, `node-sql-parser`, `exceljs`, `jose`, `zod`, `@google/genai`) + Express + Vite stack so every workflow executes genuinely end-to-end on port 3000.

---

### 1.2 Missing Technical Specifications & Unresolved OTDs

- **OTD-02 (SQL Server driver):** No `mssql` daemon in local sandbox; adapter will implement full dialect validation (`TransactSQL` AST via `node-sql-parser`), capability descriptor, SSRF check, and parameterized adapter contract (real TCP/TLS connection test + sanitized error mapping).
- **OTD-05 (Isolated Python sandbox):** Excluded in MVP per FR-078 / P8.5; declarative transform IR handles all ETL safely with zero `exec()`/`eval()`.
- **OTD-06 (Affected-row preview strategy):** Implement dialect-aware `SELECT COUNT(*)` dry-run transformation from `UPDATE`/`DELETE` `WHERE` predicates with explicit warning fallback when unestimable.
- **OTD-07 (Large-input dataframe engine):** Streaming chunked line/record processor in Node.js with configurable memory/row caps (`FR-110`) and temp-file spill/validation before promotion.
- **OTD-08 (Schema context retrieval):** Deterministic keyword/token relevance scorer with configurable object & token budget (`FR-043`, `NFR-016`).
- **OTD-09 (Prompt storage):** Metadata-only `llm_calls` by default; no raw prompt/completion storage in logs or telemetry.
- **OTD-11 (Hash params & lifetimes):** `scrypt` (N=16384, r=8, p=1) + 12-char min password policy; 15-min access JWT, 7-day rotated refresh token, 24h email verification, 1h password reset, 10-min write proposal expiry.
- **OTD-12 (KMS / envelope encryption):** AES-256-GCM per-record data key wrapped by server master key (`KEY_ENCRYPTION_SECRET` from `process.env`, with `key_id` versioning and key rotation endpoint in Admin).
- **OTD-13 (Status delivery):** Polling with backoff (1s -> 3s -> 10s cap) in MVP + SSE (`/v1/tasks/:id/events`) in Phase 12 with automatic fallback.
- **OTD-14 (Export limits):** Configurable max export rows (default 100,000) and CSV/JSON/XLSX formats.

---

### 1.3 Component Dependencies & Architectural Risks

- **Dependencies:** Auth/Tenant Scope -> Connections/Files -> Discovery/Profiling -> Tasks/Workers/LLM Gateway -> Agent Orchestrator -> SQL Validator/Executor & ETL Executor -> Chats/Results -> Hardening/Admin/Write Confirmation.
- **Key Risks Mitigated:**
  1. *LLM generating destructive/multi-statement SQL:* Mitigated by `node-sql-parser` deterministic AST validator + comment stripping + snapshot object resolution + read-only enforcement.
  2. *SSRF via connection hostnames:* Mitigated by structured-only fields + DNS resolution check against loopback/private/link-local/metadata CIDRs + admin allowlist + re-validation on use.
  3. *Secret leakage in logs/prompts/API:* Mitigated by envelope encryption decrypted only in adapters + log redaction filter + stripped agent state.
  4. *Arbitrary code execution in ETL:* Mitigated by strictly declarative IR + restricted expression parser (no `eval`, `Function`, `import`, or prototype property access).
  5. *Cross-tenant IDOR:* Mitigated by mandatory `ownerId` parameter in all repository methods returning `resource.not_found`.

---

### 1.4 Requirement-to-Implementation Traceability Checklist

- **Auth & Users (`FR-001–012`, `FR-100–104`, `AC-01`, `AC-11`):** `server/auth/`, `server/users/`, `src/pages/auth/`, `src/pages/SettingsPage.tsx`
- **Connections & SSRF (`FR-013–025`, `FR-105–108`, `NFR-041`, `NFR-045`, `AC-02`):** `server/connections/`, `server/discovery/`, `src/pages/connections/`
- **Files, Profiling & ETL (`FR-026–034`, `FR-039–040`, `FR-073–083`, `FR-109–110`, `AC-04`, `AC-08`):** `server/files/`, `server/etl/`, `src/pages/datasets/`
- **Tasks, LLM Gateway & Consent (`FR-086–089`, `FR-111–125`, `AC-12–14`):** `server/tasks/`, `server/llm/`, `src/pages/tasks/`, `src/components/ConsentCard.tsx`
- **Orchestration & SQL (`FR-035–072`, `AC-03`, `AC-05–07`):** `server/agents/`, `server/sqlops/`, `src/pages/chats/`
- **Chats, Results & Exports (`FR-084–094`, `AC-09`):** `server/chats/`, `server/results/`, `src/components/chat/`, `src/components/ResultViewer.tsx`
- **Admin, Audit & Settings (`FR-095–099`, `FR-119`, `AC-10`):** `server/admin/`, `server/audit/`, `src/pages/AdminPage.tsx`, `src/pages/SettingsPage.tsx`

---

## 2. Actionable Phase-by-Phase Implementation Checklist (Preserving Original Order)

- [ ] **Phase 0 · Decision Gate and Project Setup** (`P0.1–P0.4`): Lock decisions, create modular workspace structure (`server/`, `src/`, `tests/`, `docs/`), configure TypeScript strictness, `.env.example`, `metadata.json`, `index.html`, and sample DB fixture.
- [ ] **Phase 1 · Platform Foundation** (`P1.1–P1.8`): Typed settings, layered architecture, SQLite application DB + migrations (`users`, `platform_settings`, `audit_events` + append-only guards), error envelope, correlation ID, log redaction, rate limiter & locks, local owner-prefixed object storage, base React UI shell + design tokens + shared UI library.
- [ ] **Phase 2 · Authentication and User Management** (`P2.1–P2.8`): Registration, scrypt hashing, email verification tokens + dev mail catcher, JWT access (`kid`) + rotated opaque refresh tokens with family revocation, login/refresh/logout/reset, auth/role/owner-scope guards, uniform responses, auth UI + tests.
- [ ] **Phase 3 · Database Connections and Schema Discovery** (`P3.1–P3.8`): Adapter interface + SQLite/PostgreSQL/MySQL/MSSQL adapters, SSRF destination policy + allowlist, AES-256-GCM envelope encryption, driver error sanitizer, connection CRUD/test/delete, versioned `schema_snapshots` discovery, connection UI + Schema Explorer + SSRF/adapter tests.
- [ ] **Phase 4 · File Upload and Dataset Profiling** (`P4.1–P4.6`): Chunked resumable upload sessions, format/MIME/structural validation, streaming CSV/JSON/XLSX profiler with masking & warnings, retention expiry, upload & dataset UI + tests.
- [ ] **Phase 5 · Task Service, Workers and LLM Gateway** (`P5.1–P5.7`): Task state machine + idempotency + concurrency limits + cancellation + sweeper, background task runner with owner re-verification & chat locks, DB-backed provider/model registry, `@google/genai` LLM Gateway with timeouts/retries/circuit breaker/metadata logging, consent gate (`/v1/me/consents`), Task UI & Consent UI + tests.
- [ ] **Phase 6 · LangGraph-Style Orchestration** (`P6.1–P6.6`): Typed checkpointed state (`agent_runs`), nodes (`context_loader`, `router`, `clarify`, `schema_helper`, `review`, `respond`, `unsupported`), schema/history budget trimming, versioned prompt templates (`name@version`), clarification loop, per-node timeouts & safe retries + agent tests.
- [ ] **Phase 7 · SQL Generation, Validation and Read Execution** (`P7.1–P7.6`): `sql_planner` node, deterministic `node-sql-parser` AST validator (single statement, no DDL/admin, snapshot resolution, row limit, dangerous function denylist, comment strip + re-parse, `sql_writes` feature flag), read-only executor + `query_runs`, advisory review, Chat Proposal/SQL/Result UI + fuzz tests.
- [ ] **Phase 8 · ETL Pipeline** (`P8.1–P8.6`): Declarative Transform IR (`select`, `rename`, `cast`, `filter`, `sort`, `deduplicate`, `join`, `group_by`, `derive`, `fillna`, `limit`) + restricted expression parser, `etl_planner` & `etl_validator`, chunked/bounded executor, temp-then-promote validated `result_artifacts`, zero `exec`/`eval` verification, ETL Plan UI + tests.
- [ ] **Phase 9 · Chat History, Results and Exports** (`P9.1–P9.5`): Chat CRUD/archive/delete, active connection/dataset binding with system messages, `POST /v1/chats/:id/messages`, Results API with cursor pagination & expiring download links, full Chat Workspace + Result Viewer + Task History UI + end-to-end tests.
- [ ] **Phase 10 · Testing, Security Review and Performance Hardening** (`P10.1–P10.6`): Full OpenAPI/route authorization matrix test, consolidated security suite (SSRF, enumeration, token replay, redaction, prompt injection, ETL escape), reliability drills, performance check, independent security review.
- [ ] **Phase 11 · Build, Configuration and Deployment Readiness** (`P11.1–P11.6`): Production `server.ts` + `npm run build` verification, secret/env checks, feature flag defaults, monitoring/metrics endpoints, operational runbook docs.
- [ ] **Phase 12 · Production Release** (`P12.1–P12.10`): SQL Writes (`sql_proposals` lifecycle, affected-row preview, hash/snapshot/expiry re-validation, transactional commit/rollback + write audit events, Confirmation Dialog), Admin Console (`/admin`), SSE task events (`/v1/tasks/:id/events`) + task cancellation, Excel worksheet selection & Excel output, key rotation & backup/restore procedures + full test suite.
