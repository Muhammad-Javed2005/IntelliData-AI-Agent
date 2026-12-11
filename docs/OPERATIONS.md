# IntelliData-AI Operational Runbook

## 1. Runtime & Health Checks
- **Service entrypoint:** `server.ts` serves the Express `/v1` API and Vite/built React SPA on port `3000` (`PORT` env override).
- **Liveness probe:** `GET /health` returns `{ status: "ok", service: "intellidata-api" }`.
- **Readiness probe:** `GET /ready` executes `SELECT 1` on `data/intellidata.sqlite` and checks writable `data/storage`. Returns `503` if the database or storage directory is unavailable.
- **Metrics & Telemetry:** Structured JSON logs go to stdout with automatic secret redaction (`correlation_id`, `task_id`). Operational HTTP, task, and LLM metrics are exposed via `GET /v1/admin/overview` for administrators.

## 2. Secret & Key Rotation

### JWT Access Token Signing Key (`JWT_SIGNING_SECRET`)
1. Generate a high-entropy 32-byte secret.
2. Copy the current `JWT_SIGNING_SECRET` into `PREVIOUS_JWT_SIGNING_SECRET`.
3. Set the new `JWT_SIGNING_SECRET` and increment `JWT_KEY_ID` (e.g. `key-v2`).
4. Restart the service cleanly. Existing access tokens signed by the previous key continue validating until their short TTL expires.
5. After 15 minutes, clear `PREVIOUS_JWT_SIGNING_SECRET`.

### Database Secret Envelope KEK (`KEY_ENCRYPTION_SECRET`)
1. Copy the existing `KEY_ENCRYPTION_SECRET` into `PREVIOUS_KEY_ENCRYPTION_SECRET`.
2. Set the new `KEY_ENCRYPTION_SECRET` and update `KEY_ENCRYPTION_KEY_ID` (e.g. `kek-v2`).
3. Restart the service (decryption falls back automatically to `PREVIOUS_KEY_ENCRYPTION_SECRET`).
4. In the Admin Console (`Admin -> Key Rotation`) or via `POST /v1/admin/security/rotate-dek-kek`, trigger an atomic DEK/KEK re-wrap across `connection_secrets`.
5. Verify all rows show the new `key_id`, then remove `PREVIOUS_KEY_ENCRYPTION_SECRET`.

## 3. Incident Containment & Controls
- **Suspend Compromised Account:** Use Admin Console (`Users -> Suspend`) or `PATCH /v1/admin/users/:id/status` with `status: "suspended"`. This immediately revokes all refresh token families and blocks running/queued tasks via active-account re-verification.
- **Disable AI Write Operations:** Toggle `sql_writes` to `false` in Admin Console (`Platform Flags`) or `PATCH /v1/admin/settings`. All pending DML confirmation attempts immediately reject with `403 feature.disabled`.
- **Provider Circuit Breaker:** If an external LLM provider returns `>= 3` consecutive transient errors, the circuit opens for 60 seconds and fails fast (`llm.provider_unavailable`) while automatically checking fallback models in `llm_models`.

## 4. Retention, Cleanup & Stuck Tasks
- `sweepExpiredResources(db)` runs on server startup and every 5 minutes:
  - Deletes expired `result_artifacts` and their files in `data/storage`.
  - Cleans expired `uploaded_files` bytes, detaches `chat_sessions.active_dataset_id`, and marks files `expired`.
  - Expires abandoned `upload_sessions` and marks stuck non-terminal `tasks` older than 30 minutes as `expired`.

## 5. Backup & Restore
- Application metadata resides in `data/intellidata.sqlite` (WAL mode) and uploaded/generated objects reside in `data/storage/tenant/<user_id>/...`.
- Take backups during quiescent windows or using SQLite online `.backup` API alongside a snapshot of `data/storage/`.
