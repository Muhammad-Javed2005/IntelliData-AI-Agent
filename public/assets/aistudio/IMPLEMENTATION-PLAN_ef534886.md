# IntelliData-AI Implementation Plan

**Target file:** `docs/IMPLEMENTATION-PLAN.md`
**Version:** 1.0 · **Status:** Draft for approval · **Date:** 7 December 2026
**References:** `docs/SRS.md` §4.12, `docs/PRD.md` §9–§10, `docs/TRD.md` §2–§14, `docs/ARCHITECTURE.md`, `docs/DESIGN.md`

Phases 0–11 deliver the MVP pilot. Phase 12 covers Production, Phase 13 Future. Task IDs are `P<phase>.<n>`. Verification items are release gates for that phase. Nothing below exists in the baseline repository except the PoC patterns noted in TRD §1.2; the PoC code is referenced, not extended in place.

## Phase 0 · Decision Gate and Project Setup

**Dependencies:** Approval of SRS, PRD, TRD, ARCHITECTURE, DESIGN (OTD-01, OTD-03, OTD-04, OTD-15 resolved in TRD §16–§17; see §Unresolved Decisions).

1. P0.1 Lock resolved Phase-0 decisions (OTD-01/03/04/15) and provisional DB versions from TRD §2.2/§16 before any schema is written.
2. P0.2 Create the monorepo layout:
   ```text
   apps/api/        FastAPI (core, auth, users, connections, discovery, files, chats, agents, llm, sqlops, etl, tasks, audit, admin)
   apps/worker/     Worker entrypoints (sql, etl, discovery queues)
   apps/web/        Next.js (app/(auth), app/(workspace), app/(admin), components, lib/api)
   packages/contracts/  OpenAPI export + generated TS client
   infra/           Dockerfiles, compose, CI workflows, migration job
   docs/            Existing documents
   tests/           Cross-service integration, security and e2e suites
   ```
3. P0.3 Tooling: Python 3.12 lockfile, Node 20 lockfile, Ruff, Black, mypy, ESLint, TypeScript strict, pre-commit hooks, `.env.example` with no secrets.
4. P0.4 Keep the PoC under `legacy/` read-only for reference; retain only `sample_db` loader as a test fixture.

**Deliverables:** Repository skeleton, tooling config, decision log entry.
**Verification:** `lint`, `typecheck` and empty test suites pass in CI; no secrets detected by secret scan.

## Phase 1 · Platform Foundation

**Dependencies:** Phase 0.

1. P1.1 FastAPI app factory, typed settings model that refuses startup on missing config, `/health` and `/ready`.
2. P1.2 Layering enforced: routers → services → engines → repositories → adapters; import-linter rules block skips.
3. P1.3 Application PostgreSQL via async SQLAlchemy; Alembic initialised; migration 0001 creates `users`, `platform_settings` and `audit_events` with the append-only DB role.
4. P1.4 Error envelope (code, message, field, correlation id, retryable), correlation-id middleware, structured JSON logging with redaction filter.
5. P1.5 Redis client, rate-limit dependency, lock helper.
6. P1.6 Object storage adapter (S3-compatible) with owner-prefixed keys and expiring links.
7. P1.7 Next.js shell: route groups, sidebar layout, design tokens, Button/Input/StatusBadge/Card/Toast/EmptyState/Skeleton components, generated API client pipeline from OpenAPI.
8. P1.8 Docker Compose: api, worker, web, app PostgreSQL, Redis, MinIO, mail catcher, sample PG/MySQL/MSSQL/SQLite targets.

**Deliverables:** Bootable stack via `docker compose up`, migration job, base UI shell.
**Verification:** `/ready` reports DB, Redis, storage; redaction test proves a known secret string never appears in logs; layering lint fails on a deliberate violation; OpenAPI export regenerates the TS client without diff drift.

## Phase 2 · Authentication and User Management

**Dependencies:** Phase 1. Covers FR-001–FR-012, FR-100–FR-104, ER-003, NFR-005.

1. P2.1 Registration with normalised email, Argon2id hashing, configurable password policy.
2. P2.2 Email tokens table; verification and resend flows; transactional email adapter with mail-catcher in dev.
3. P2.3 JWT access tokens (`kid` rotation window), opaque rotated refresh tokens with family revocation; HttpOnly cookie via Next.js route handler.
4. P2.4 Login, refresh, logout, password-reset request and confirm; reset revokes all refresh tokens.
5. P2.5 Auth dependency verifying signature, issuer, audience, expiry and user status; role guard; owner-scope requirement in the repository base class.
6. P2.6 Uniform responses and timing for login, resend and reset; rate limits on all auth endpoints.
7. P2.7 Frontend: Register, Verify, Login, Reset request/confirm, unverified banner, Settings profile page.
8. P2.8 Audit events for register, verify, login, logout, reset, suspend.

**Deliverables:** Working auth end to end, `users`/`email_tokens`/`refresh_tokens` migrations.
**Verification:** Token-lifecycle unit tests (expiry, tamper, reuse → family revoked); enumeration timing test within tolerance; unverified user blocked from data routes; AC-01 and AC-11 pass; no plaintext password in DB dump or logs.

## Phase 3 · Database Connections and Schema Discovery

**Dependencies:** Phase 2; OTD-02 for SQL Server. Covers FR-013–FR-025, FR-035–FR-038, FR-105–FR-107.

1. P3.1 Adapter interface (test, discover, read, write, estimate, cancel, error-map, capabilities) and one implementation per approved engine.
2. P3.2 Destination policy: structured fields only, allowed ports per type, resolve-and-reject (loopback, link-local, metadata, private ranges), pinned address, re-validation on retry; admin allowlist table.
3. P3.3 Envelope encryption with KMS-backed master key; `db_connections` + `connection_secrets` migrations; decrypt only inside adapters.
4. P3.4 Driver error sanitiser (strip DSN, user, password).
5. P3.5 Connection CRUD, test, enable/disable, delete with in-flight task failure; read-only vs write role selection.
6. P3.6 Discovery worker: versioned `schema_snapshots`, per-connection Redis lock, refresh endpoint.
7. P3.7 SQLite adapter bound to owner-isolated storage ids, read-only open by default.
8. P3.8 Frontend: connection list, per-type form, test-before-save, masked secrets, schema tree view, delete-by-name dialog.

**Deliverables:** Adapters for the approved set, policy module, discovery worker, connection UI.
**Verification:** Integration tests per adapter in containers (connect, discover, read, timeout, cancel); SSRF suite (NFR-045) all blocked before socket open; cross-user connection id returns `resource.not_found`; snapshot version increments on refresh; AC-02 passes.

## Phase 4 · File Upload and Dataset Profiling

**Dependencies:** Phase 2, P1.6. Covers FR-026–FR-030, FR-032–FR-034, FR-039–FR-040, FR-042, FR-109–FR-110, ER-012.

1. P4.1 Upload sessions with chunked parts, resume from last acknowledged part, assembly with checksum, part expiry on failure.
2. P4.2 Validation: extension, sniffed MIME, structural parse of head, encrypted/malformed rejection, configurable size limit from `platform_settings`.
3. P4.3 Profiling in discovery worker: streaming CSV (dialect sniff), streaming JSON record arrays, Excel read-only mode using the approved MVP single-sheet rule (the exact rule is a Product decision); profile JSON with types, nulls, distinct estimates, header warnings, 100-row preview.
4. P4.4 Sample masking policy shared with database samples.
5. P4.5 Retention job expiring files and recording audit events.
6. P4.6 Frontend: dropzone, progress with pause/resume/cancel, dataset page with profile and preview. Multi-sheet Excel selection is deferred to Phase 12 (P12.8).

**Deliverables:** `uploaded_files`, `upload_sessions`, `datasets` migrations; upload and profiling services; dataset UI.
**Verification:** Interrupted 200 MB upload resumes without restart; malformed/encrypted/oversized files rejected with specific codes; path-traversal names stored under generated keys only; profiler stays within worker memory budget on a file 2× the budget (chunked path); AC-04 passes.

## Phase 5 · Task Service, Workers and LLM Gateway

**Dependencies:** Phase 1. Covers FR-086–FR-088, FR-111–FR-115, FR-116–FR-118, FR-120–FR-125, NFR-018–NFR-019, NFR-026.

1. P5.1 `tasks`, `task_events`, `agent_runs`, `llm_providers`, `llm_models`, `llm_calls`, `consents` migrations.
2. P5.2 Task service: create, enqueue by queue, state machine with persisted transitions, idempotency keys, per-user and global concurrency limits, cancel flag (`FR-115`, `ER-013`) and stuck-task sweeper.
3. P5.3 Worker base: owner re-verification, per-chat lock, heartbeat, graceful drain.
4. P5.4 Provider registry (DB-backed, admin-editable), selection pipeline (task class → candidates → consent filter → cost policy → ordered fallbacks).
5. P5.5 Gateway: single egress, keys by secret reference, timeouts, bounded retries, circuit breaker, structured-output schema validation, metadata-only `llm_calls`.
6. P5.6 Consent gate with versioned policy; `/me/consents` endpoints; consent card UI.
7. P5.7 Task drawer and task cards in the frontend with polling backoff.

**Deliverables:** Task and worker framework, LLM gateway, consent flow.
**Verification:** Worker killed mid-task → task ends failed/timeout, never succeeded; provider-response race during a retry is discarded without execution (ER-013); fallback test: no compliant fallback → safe failure, zero outbound calls; consent withdrawn → external call blocked; AC-12, AC-13, AC-14 pass.

## Phase 6 · LangGraph Orchestration

**Dependencies:** Phase 5. Covers FR-041–FR-052, FR-124.

1. P6.1 Typed graph state (ids and summaries only); checkpointer on the chosen backend writing `agent_runs`.
2. P6.2 Nodes: `context_loader`, `router`, `clarify`, `schema_helper`, `review`, `respond`, `unsupported`; planner and validator nodes wired in Phases 7–8.
3. P6.3 Schema context selection with object and token budgets; conversation trimming with running summary.
4. P6.4 Versioned prompt files `name@version`, loaded at startup, recorded per call.
5. P6.5 Clarification loop: task enters awaiting-clarification, resumes on user reply in the same task.
6. P6.6 Per-node timeouts and transient-only retry with idempotency check against `query_runs`/`etl_runs`.

**Deliverables:** Graph package with stubbed-provider test harness.
**Verification:** Graph tests with malformed, oversized and injected model outputs all fail closed; state snapshot contains no credential or raw data field (assertion test); checkpoint resume after forced interruption; AC-05 passes.

## Phase 7 · SQL Generation, Validation and Read Execution

**Dependencies:** Phases 3, 6. Covers FR-053, FR-055, FR-057–FR-064, FR-071 (MVP read-only).

1. P7.1 `sql_planner` node producing dialect-specific candidate SQL from selected schema context.
2. P7.2 Deterministic validator on `sqlglot` AST: parse, single statement, permitted type, DDL/admin rejection, object resolution against snapshot, row-limit injection/cap, dangerous-function denylist, comment strip and re-parse, dialect verification.
3. P7.3 Read execution service: read-only role, statement timeout, bound parameters, streamed bounded preview, artifact promotion for large results; `query_runs` record.
4. P7.4 Advisory LLM review after validation; cannot override rejection.
5. P7.5 Write-path statements (`INSERT`/`UPDATE`/`DELETE`) rejected at validator in MVP behind feature flag `sql_writes=false`.
6. P7.6 Frontend: proposal card, read-only SQL block, result card.

**Deliverables:** Validator module with rule registry, execution service, SQL nodes.
**Verification:** Validator rule tests per dialect including multi-statement, hidden-comment, no-WHERE and metadata-function cases; zero prohibited statements reach a container database across the fuzz set; a mocked model returning `DROP TABLE` never contacts the DB; AC-06 passes; "prohibited SQL executed" metric wired and asserted zero.

## Phase 8 · ETL Pipeline

**Dependencies:** Phases 4, 6; OTD-07. Covers FR-073–FR-076, FR-078–FR-080, FR-082–FR-083 (CSV/JSON outputs; Excel output in P12.8).

1. P8.1 Transform IR Pydantic models (`select`, `rename`, `cast`, `filter`, `sort`, `deduplicate`, `join`, `group_by`, `derive`, `fillna`, `limit`) and restricted expression grammar.
2. P8.2 `etl_planner` node emitting IR; `etl_validator` checking schema, column references and grammar; `etl_plans` with `plan_hash`.
3. P8.3 Executor mapping IR to dataframe operations with chunked/streaming paths and bounded spill; memory-limit error.
4. P8.4 Output validation (readable, expected columns, row count), temp-then-promote to `result_artifacts`; `etl_runs` record.
5. P8.5 Generated-code path explicitly absent; `exec` usage blocked by lint rule across `apps/`.
6. P8.6 Frontend: plan stepper card, output card, download.

**Deliverables:** IR package, executor, ETL nodes, plan UI.
**Verification:** Grammar tests reject attribute access, imports and non-allowlisted calls; join/group over input 2× memory budget spills or fails cleanly; partial output never promoted on injected failure; lint fails on any `exec(`/`eval(`; AC-08 (declarative path) passes.

## Phase 9 · Chat History, Results and Exports

**Dependencies:** Phases 5–8. Covers FR-084–FR-094, FR-022–FR-023.

1. P9.1 `chat_sessions`, `messages`, `result_artifacts` migrations; message types user/assistant/clarification/proposal/system.
2. P9.2 Chat CRUD, archive, delete with configured retention (FR-093), active-connection binding with system message, `POST /chats/{id}/messages` creating the task.
3. P9.3 Results API: metadata, cursor-paginated rows, expiring download links; retention job for artifacts.
4. P9.4 Task history pages and result viewer (virtualised table, sticky header, load more, export).
5. P9.5 Chat UI per DESIGN §7: source selector, message types, composer lock while a task runs.

**Deliverables:** Complete chat and results experience.
**Verification:** AC-03 and AC-09 pass; cross-user chat/task/result ids denied along the full ownership chain; expired download link returns 403; pilot journeys (connect → ask → result; upload → transform → download) pass end to end.

## Phase 10 · Testing, Security Review and Performance (MVP Hardening)

**Dependencies:** Phases 1–9.

1. P10.1 Authorization matrix test generated from the OpenAPI document: every protected route × roles × ownership.
2. P10.2 Security suite consolidated: SSRF, enumeration timing, token replay, log redaction, prompt-injection fixtures, ETL escape attempts.
3. P10.3 Dependency and image vulnerability scan; critical findings resolved or formally waived (NFR-007).
4. P10.4 Load test validating provisional NFR-011–NFR-014; record measured values and update SRS provisional markers via change control.
5. P10.5 Reliability drills: worker kill, Redis restart, provider outage, storage unavailability.
6. P10.6 External security review of auth, connection secrets, SSRF, validator and isolation.

**Deliverables:** Test reports, waiver log, performance baseline, review findings closed or accepted.
**Verification:** All zero-tolerance metrics (prohibited SQL executed, cross-user access, secret exposure, ETL escape, false success) at zero in CI and drills; PRD §9.2 exit conditions ticked.

## Phase 11 · Docker, CI/CD and Deployment

**Dependencies:** Phase 1 for images; Phase 10 for gates.

1. P11.1 Multi-stage images: `api`, `worker`, `web`, `migrate`; non-root, pinned digests, lockfiles.
2. P11.2 CI pipeline: lint/type → unit → integration (containerised DBs) → agent tests → security suite → build → scan → publish.
3. P11.3 Staging deploy: migration job, rolling API/web, worker drain, deny-by-default outbound network egress rules (`FR-108`, `NFR-041`), smoke and e2e journeys.
4. P11.4 Production config from secret store; deny-by-default outbound network egress rules for API and workers (FR-108, NFR-041); feature flags `sql_writes`, `generated_code_etl`, `sse` default off.
5. P11.5 Monitoring: traces, metrics and alerts per TRD §13.4; security dashboard separate from reliability.
6. P11.6 Runbooks: stuck tasks, provider disablement, key rotation, incident response, rollback (previous image tag; forward-compatible migrations).

**Deliverables:** Green pipeline, staging environment, runbooks.
**Verification:** Rollback drill succeeds without schema rollback; alert fires on injected prohibited-SQL metric; manual production gate enforced; MVP pilot release approved.

## Phase 12 · Production Release

**Dependencies:** MVP pilot review (PRD §19.3 step 3); OTD-05, OTD-06, OTD-10, OTD-13, OTD-14.

1. P12.1 SQL writes: `sql_proposals` lifecycle, affected-row preview per adapter, confirmation re-validation (owner, expiry, hash, connection, snapshot), transactional execution under proposal idempotency key, write audit events (FR-054, FR-056, FR-065–FR-070, FR-072). Enable `sql_writes` per environment after AC-07 passes.
2. P12.2 Confirmation dialog per DESIGN §8 including expiry countdown and no-estimate variant.
3. P12.3 Admin console: health, aggregate tasks, suspend/reactivate, settings, provider/model defaults (FR-095–FR-099, FR-119).
4. P12.4 SSE task events with polling fallback; cancellation of running operations where adapters support it (FR-089).
5. P12.5 Backups and recovery procedure for app DB and storage; restore drill.
6. P12.6 Horizontal scaling validation for API and workers; shared storage confirmed.
7. P12.7 WCAG 2.1 AA audit on primary workflows; dark mode if retained.
8. P12.8 Excel worksheet selection (FR-031), Excel output (FR-081), result export limits.
9. P12.9 Private database connectivity per OTD-10; generated-code ETL only if OTD-05 runtime passes isolation tests (FR-077).
10. P12.10 Production KMS rotation cadence finalised (OTD-12); password-hash and token lifetimes confirmed against OTD-11.

**Deliverables:** Production-tagged release, admin tooling, write capability behind flag.
**Verification:** AC-07 passes across all adapters; duplicate-write test after worker restart returns one committed row; restore drill meets documented RPO/RTO; accessibility audit closed; NFR-020 availability target measured for one full cycle on staging.

## Phase 13 · Future Enhancements

Not scheduled; each requires an SRS change before implementation: user-selectable approved models (FR-126), team workspaces (activate reserved workspace model), reusable ETL recipes, scheduled tasks, additional adapters and output formats, saved query templates, data-quality rule libraries, self-hosted model options, usage and cost controls, multi-statement policy (OTD-16).

## Production-Readiness Checklist

- [ ] All SRS MVP and Production requirements traced to passing tests
- [ ] Zero-tolerance metrics at zero for the full pilot period
- [ ] No critical vulnerability without written waiver
- [ ] Secrets only in secret store; redaction verified on production log sample
- [ ] SSRF suite and egress rules verified in the production network
- [ ] Validator rule set frozen and versioned; prohibited-SQL alert live
- [ ] `exec`/`eval` lint active; generated-code path disabled unless OTD-05 runtime approved
- [ ] Confirmation lifecycle, idempotency and rollback tested per adapter
- [ ] Consent records versioned; provider list approved by privacy owner
- [ ] Backups restored successfully in drill; retention jobs running
- [ ] Health, readiness, heartbeat, traces and alerts verified end to end
- [ ] Rollback drill completed on the release candidate
- [ ] Runbooks and incident response signed off
- [ ] Accessibility audit closed for primary workflows
- [ ] Provisional SRS targets replaced with measured values

## Unresolved Decisions

| Blocks | Decision |
|---|---|
| Phase 3 | OTD-02 SQL Server driver and licensing |
| Phase 8 | OTD-07 dataframe engine for large inputs |
| Phase 7 tuning | OTD-08 schema context retrieval method |
| Phase 10 | OTD-09 prompt/completion storage for debugging; OTD-11 hash parameters and token lifetimes; OTD-12 KMS and rotation |
| Phase 12 | OTD-05 sandbox runtime; OTD-06 affected-row preview strategy; OTD-10 private connectivity; OTD-13 SSE default; OTD-14 export limits |
| Phase 13 | OTD-16 multi-statement policy |
| Product | Pilot cohort size, retention periods, provider list, generated-Python availability, SQL-write release timing, editable SQL editor, confirmation gesture, dataset-as-chat-source (PRD §20, DESIGN §13) |

## Document Report

- **File:** `docs/IMPLEMENTATION-PLAN.md`
- **Approximate length:** 245 lines
- **Phases created:** 14 (Phase 0 decision gate and setup; 1 foundation; 2 authentication; 3 connections and discovery; 4 uploads and profiling; 5 tasks, workers and LLM gateway; 6 LangGraph orchestration; 7 SQL generation, validation and read execution; 8 ETL pipeline; 9 chat, results and exports; 10 testing, security and performance; 11 Docker, CI/CD and deployment; 12 Production release; 13 Future enhancements), plus a production-readiness checklist.
- **Unresolved decisions:** 12 technical items (OTD-02, OTD-07, OTD-08, OTD-09, OTD-11, OTD-12, OTD-05, OTD-06, OTD-10, OTD-13, OTD-14, OTD-16) mapped to the phases they block, plus open product and design decisions carried from PRD §20 and DESIGN §13. Four Phase-0 gate decisions (OTD-01, OTD-03, OTD-04, OTD-15) have been resolved and recorded in TRD §16.
- **No other files or source code were changed.**