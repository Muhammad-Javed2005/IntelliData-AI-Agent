# IntelliData-AI Product Requirements Document

**Target file:** `docs/PRD.md`  
**Document version:** 1.0  
**Status:** Draft for approval  
**Date:** 7 December 2026

## 1. Product Summary

IntelliData-AI is a web-based data automation platform that enables users to query databases and transform structured files through natural-language conversations.

The product will turn the existing `AI_Data_Agent` proof of concept into a secure, persistent, multi-user platform. The MVP will focus on authenticated access, managed database connections, schema-aware read-only SQL, structured file processing, safe AI orchestration and task history.

SQL writes, broader administrative controls and advanced model selection will follow after the read-only and ETL workflows meet security and reliability requirements.

## 2. Product Vision

Enable technical and non-technical users to work with structured data through natural language without giving AI models direct or uncontrolled access to databases, credentials, files or execution environments.

IntelliData-AI should make common data work easier while preserving the controls expected from a production data platform:

- Explicit ownership and permissions.
- Schema-aware responses.
- Deterministic validation.
- Isolated execution.
- Human review for high-risk actions.
- Traceable tasks and results.
- Privacy controls for external AI processing.

## 3. Problem Statement

Working with databases and structured files typically requires knowledge of SQL, Python, database tools and data-cleaning workflows. This creates several problems:

- Business users depend on engineers for routine data questions.
- Analysts repeatedly write similar SQL and Pandas transformations.
- Switching between databases, spreadsheets, scripts and chat tools fragments the workflow.
- AI-generated SQL or Python can be unsafe when executed without deterministic controls.
- Existing AI data tools may expose sensitive schema or sample data to external providers without sufficient user awareness.
- Long-running or failed operations are difficult to track without persistent tasks, logs and results.

The existing repository demonstrates basic LangGraph routing, PostgreSQL query generation and Pandas-based ETL. It does not provide the authentication, persistence, isolation, multi-database support or deterministic safety controls required for production use.

## 4. Product Goals

### 4.1 Primary Goals

1. Allow authenticated users to connect approved data sources and upload supported files.
2. Let users ask natural-language questions about connected databases and datasets.
3. Generate and execute safe, schema-aware read-only SQL in the MVP.
4. Support reviewable file transformation workflows using controlled ETL operations.
5. Keep database credentials, provider keys and user data outside untrusted AI prompts.
6. Persist chats, tasks, results and execution metadata.
7. Provide clear clarification, validation, progress and error states.
8. Establish the architecture required for confirmed transactional SQL writes after MVP.

### 4.2 Non-Goals

IntelliData-AI is not intended to be:

- A database administration console.
- A database backup or recovery product.
- A real-time replication or change-data-capture service.
- A general-purpose Python or shell execution environment.
- A business intelligence dashboard builder.
- An autonomous agent that makes unrestricted data changes.
- An unstructured document analysis platform in the initial releases.

## 5. Target Users

| User | Primary need | Expected value |
|---|---|---|
| Data analyst | Query databases and transform files faster | Less repetitive SQL and Pandas work |
| Operations user | Answer routine data questions without writing code | Faster access to approved data |
| Data engineer | Standardize and review recurring transformations | Controlled execution and traceability |
| Product or business manager | Explore operational data through natural language | Reduced dependency on ad hoc analyst requests |
| System administrator | Control users, limits, providers and platform health | Secure and observable operation |

The MVP is intended for controlled pilot users who understand the source data and can verify generated results. General production availability requires completion of the Production requirements defined in the SRS.

## 6. Product Principles

### 6.1 AI Proposes, Controlled Services Execute

AI models may generate plans, SQL and transformation instructions. They shall not directly control database or code execution.

### 6.2 Safety Before Autonomy

When a request is incomplete, ambiguous or high risk, the system should ask for clarification or stop. It should not infer values that could expose or modify data.

### 6.3 Relevant Context Only

Agents should receive only the schema, dataset, conversation and task context needed for the current request.

### 6.4 Transparent Operations

Users should see what the platform plans to do, what data source it will use and whether a task is waiting, running, completed, cancelled or failed.

### 6.5 User-Owned Resources

Connections, files, chats, tasks and results must be isolated by owner and protected by server-side authorization.

## 7. Core User Journey

1. The user registers and verifies their email address.
2. The user logs in and enters the workspace.
3. The user either:
   - Creates and tests a database connection, or
   - Uploads a CSV, JSON or Excel file.
4. IntelliData-AI discovers the available schema or dataset structure.
5. The user creates a chat and selects one active database connection or dataset context.
6. The user asks a natural-language question or requests a transformation.
7. The main router classifies the request.
8. If required information is missing, the system asks a focused clarification question.
9. The relevant agent creates SQL or an ETL plan.
10. Deterministic services validate the proposed operation.
11. The controlled execution service runs the approved read-only SQL or ETL task.
12. The user sees progress, a concise explanation and a bounded result preview.
13. Large results are made available as authorized result artifacts.
14. The chat, task status and result metadata remain available in history.

Post-MVP write operations add a mandatory proposal, preview, confirmation and transactional execution stage.

## 8. Major Product Features

### 8.1 Identity and Access

- Registration using email and password.
- Email verification.
- Login and protected sessions.
- JWT access and refresh tokens.
- Password-reset workflow.
- Server-side ownership and authorization checks.
- Account suspension controls.

### 8.2 Database Connections

- Managed connections for SQLite, PostgreSQL, MySQL and SQL Server.
- Connection testing with sanitized errors.
- Encrypted credential storage.
- Destination and network-policy validation.
- One active database connection per chat.
- Schema discovery and refresh.
- Database-specific adapters and SQL dialect handling.

SQLite support depends on isolated storage for user-provided database files. Private network connections require an approved connectivity design and are not assumed to be generally available in the MVP.

### 8.3 File and Dataset Management

- CSV, JSON and `.xlsx` uploads.
- Validation of file type, structure and configured size limits.
- Isolated user storage under generated identifiers.
- Dataset profiling and bounded previews.
- Chunked or resumable upload for large files.
- Streaming or bounded-memory processing.
- Managed downloads and deletion.

The default 100 MB upload limit remains provisional until infrastructure and performance tests are completed.

### 8.4 AI Orchestration

- Main routing responsibility.
- SQL planning responsibility.
- ETL planning responsibility.
- Deterministic validation.
- Review and explanation.
- Clarification workflow.
- Timeouts, bounded retries and safe recovery.
- Cancellation of pending or supported running tasks.

The responsibilities may be implemented as separate LangGraph agents, deterministic services or a combination. Product behaviour and safety boundaries matter more than the number of agent processes.

### 8.5 Natural-Language SQL

The MVP will support:

- Schema-aware question interpretation.
- Dialect-aware SQL generation.
- Deterministic SQL parsing and validation.
- Single-statement `SELECT` execution.
- Configurable result limits.
- Bounded result previews.
- Managed result exports.
- Query explanation and execution metadata.

The Production release may add:

- `INSERT`, `UPDATE` and `DELETE`.
- Affected-row preview or estimate.
- Exact-SQL confirmation.
- Confirmation expiry.
- Transactional commit and rollback.
- Write-attempt audit records.

DDL and administrative SQL remain out of scope for the initial Production release.

### 8.6 ETL and File Processing

- Natural-language transformation requests.
- Reviewable transformation plans.
- Column selection and renaming.
- Type conversion.
- Filtering and sorting.
- Deduplication.
- Joins.
- Grouping and aggregation.
- Output validation.
- CSV, JSON and Excel outputs according to release scope.

The platform should prefer declarative transformation operations implemented by trusted code. If generated Python/Pandas is enabled, it must run outside the application process with restricted resources, filesystem access, imports, secrets and network access.

### 8.7 Chat, Tasks and Results

- Persistent chat sessions.
- Chronological messages and clarification exchanges.
- Task states from creation through completion.
- Progress visibility for asynchronous work.
- Cancellation where supported.
- Structured query results.
- Managed artifacts for large outputs.
- Authorized downloads.
- User-owned task and result history.

## 9. MVP Scope

The MVP is a controlled pilot release focused on safe data access and file transformation.

### 9.1 Included in MVP

| Product area | MVP capability |
|---|---|
| Accounts | Registration, email verification, login and protected access |
| Authorization | Server-side ownership checks for all user resources |
| Password recovery | Reset request and time-limited reset link |
| Connections | Create, test, list, update and delete supported connection configurations |
| Security | Encrypted secrets, sanitized errors and prohibited-destination checks |
| Chat context | One active database connection per chat |
| Files | CSV, JSON and `.xlsx` upload with basic validation |
| Discovery | Database schema and dataset profiling |
| SQL | Validated single-statement `SELECT` operations |
| SQL safety | Parsing, object checks, operation checks, limits and controlled execution |
| ETL | Declarative transformation planning and controlled processing |
| AI routing | SQL, ETL, schema, connection, clarification and unsupported intents |
| Privacy | External-provider disclosure, consent and context minimization |
| Tasks | Persistent task states, results and safe failure handling |
| History | User-owned chat, task and result history |
| Operations | Structured logs, correlation IDs and health checks |

### 9.2 MVP Exit Conditions

The MVP is ready for controlled pilot use when:

- Authentication and ownership-isolation tests pass.
- Supported database adapters pass connection, discovery and read-query integration tests.
- SQL validation rejects writes, DDL and multiple statements.
- No LLM response can bypass the controlled execution service.
- ETL jobs cannot access unauthorized files, secrets or network destinations.
- External LLM requests respect recorded consent and provider policy.
- Failed, timed-out and cancelled tasks do not report success.
- The pilot can complete the database-query and file-transformation journeys end to end.
- Known critical security vulnerabilities are resolved or explicitly block release.

## 10. Post-MVP Scope

### 10.1 Production Release

- Transactional `INSERT`, `UPDATE` and `DELETE`.
- Exact-operation confirmation and expiry.
- Affected-row preview or estimates.
- Administrative health and aggregate task views.
- Configurable platform limits.
- Stronger audit-record protection.
- Production backup and recovery procedures.
- Horizontal scaling of APIs and workers.
- Shared object storage.
- Production availability objectives.
- WCAG 2.1 Level AA coverage for primary workflows.
- Administrator-controlled provider and model defaults.
- Advanced network controls for approved private database access.
- Excel worksheet selection where multiple worksheets exist.
- Authorized cancellation of supported running operations.

### 10.2 Future Candidates

- User or workspace selection among approved models.
- Team workspaces and shared connections.
- Reusable ETL recipes.
- Scheduled queries and transformations.
- Additional database adapters.
- Additional managed output formats.
- Saved query templates.
- Data-quality rule libraries.
- Self-hosted model deployment options.
- Advanced cost and usage controls.

Future candidates are not committed until separately prioritized and added to the SRS where required.

## 11. Out of Scope

The following are excluded from MVP and the initial Production release unless requirements are formally changed:

- Autonomous SQL writes without confirmation.
- `CREATE`, `ALTER`, `DROP`, `TRUNCATE`, `GRANT` and `REVOKE`.
- Unrestricted generated Python.
- Shell-command execution.
- Unrestricted outbound network access.
- Direct access to arbitrary private network destinations.
- Database backup and restore.
- Real-time database replication.
- Dashboard or report authoring.
- Unstructured PDF or document analysis.
- Automated data sharing with third parties.
- Mobile-native applications.
- Autonomous remediation of source data.

## 12. Feature Prioritization

Priority indicates product importance, not implementation order. Security dependencies must be completed before the capability they protect is exposed.

### 12.1 Must Have

| Feature | Reason |
|---|---|
| Registration, verification and login | Establishes user identity |
| Resource ownership enforcement | Prevents cross-user access |
| Secure connection management | Required for database workflows |
| Destination and SSRF protection | Prevents unsafe outbound connections |
| One active connection per chat | Prevents source ambiguity |
| Schema and dataset discovery | Supplies grounded agent context |
| CSV, JSON and Excel upload | Enables core file workflows |
| Natural-language read-only SQL | Core database value proposition |
| Deterministic SQL validation | Prevents unsafe execution |
| Controlled SQL execution | Separates AI output from database access |
| Declarative ETL processing | Core file-transformation capability |
| Isolated file processing | Protects platform and user data |
| Clarification workflow | Prevents unsafe assumptions |
| Task and result persistence | Supports long-running and recoverable work |
| External LLM consent | Required for privacy-aware processing |
| Configured provider registry | Avoids hardcoded provider dependencies |
| Timeouts, bounded retries and cancellation controls | Prevents uncontrolled execution |
| Structured logs and audit metadata | Required for support and investigation |

### 12.2 Should Have

| Feature | Reason |
|---|---|
| Password reset | Important account-recovery capability |
| Resumable large-file uploads | Improves reliability for larger datasets |
| Excel worksheet selection | Supports common multi-sheet workbooks |
| Result export | Supports continued analysis outside the platform |
| User-requested task cancellation | Improves control over long operations |
| Administrator health view | Supports production operations |
| Model and provider policy controls | Supports cost, privacy and availability management |
| Transactional SQL writes | Expands value after read-only safety is proven |
| Affected-row preview | Required protection for SQL writes |
| Accessibility conformance | Required for general production availability |
| Backup and recovery procedures | Required for production reliability |

### 12.3 Could Have

| Feature | Reason |
|---|---|
| User-selectable approved models | Useful after policy-driven defaults are stable |
| Reusable ETL recipes | Reduces repeated setup |
| Scheduled tasks | Adds automation after execution reliability is established |
| Shared team workspaces | Supports collaboration but increases authorization complexity |
| Saved query templates | Improves repeat use |
| Additional database types | Broadens the market after core adapters are stable |
| Advanced transformation visualizations | Useful but not required for core execution |
| Self-hosted model options | Supports stricter data policies at higher operational cost |

## 13. Key User Workflows

### 13.1 Database Connection Workflow

1. The user selects a supported database type.
2. The system displays only the required connection fields.
3. The user submits the connection for testing.
4. The backend validates the destination against network policy.
5. The backend attempts the connection using the applicable adapter.
6. The system returns a sanitized success or failure result.
7. On success, encrypted connection information is stored.
8. Schema discovery creates a versioned snapshot.
9. The user may select the connection as the active source for a chat.

**Expected outcome:** The user can identify and select a working connection without credentials appearing in prompts, logs or client responses.

### 13.2 File Upload Workflow

1. The user chooses a CSV, JSON or `.xlsx` file.
2. The system validates its declared and detected format.
3. Large files use the configured chunked or resumable upload path.
4. The final stored object receives a generated identifier.
5. Dataset discovery identifies columns, inferred types, nulls and structural warnings.
6. The user sees a bounded preview.
7. The dataset becomes available for an ETL request.

**Expected outcome:** A supported, valid file becomes an owned dataset without allowing arbitrary filesystem paths.

### 13.3 Read-Only SQL Workflow

1. The user selects a chat with an active connection.
2. The user asks a database question in natural language.
3. The router sends the request to the SQL workflow.
4. Relevant schema context is retrieved.
5. The SQL responsibility produces one dialect-specific statement.
6. Deterministic validation checks statement type, objects, permissions and limits.
7. The execution service runs the validated `SELECT`.
8. The review responsibility explains the result.
9. The system stores task and result metadata.

**Expected outcome:** The user receives a bounded, traceable result without an AI model directly executing SQL.

### 13.4 SQL Write Workflow After MVP

1. The user requests an insert, update or deletion.
2. The system generates and validates the proposed SQL.
3. The system identifies the connection, operation and target objects.
4. It obtains a bounded affected-row preview or estimate where supported.
5. The user reviews the exact proposal.
6. The user explicitly confirms or rejects it.
7. An unchanged and unexpired confirmation permits transactional execution.
8. The system commits on success or rolls back on failure.
9. The outcome is added to the task and audit histories.

**Expected outcome:** No write occurs from an ambiguous request, stale confirmation or unvalidated AI response.

### 13.5 ETL Workflow

1. The user selects an owned dataset.
2. The user describes the desired output.
3. The router sends the request to the ETL workflow.
4. The system asks for clarification if required.
5. The ETL responsibility produces a reviewable plan.
6. Validated declarative operations are mapped to trusted processing code.
7. A worker processes the data using bounded resources.
8. The output is checked for readability, expected columns and row-count metadata.
9. The user receives a preview and authorized download option.

**Expected outcome:** The requested transformation produces a validated artifact without unrestricted in-process code execution.

### 13.6 Agent Failure and Recovery Workflow

1. An agent or provider call exceeds a timeout or returns a transient failure.
2. The system checks whether retry is permitted and safe.
3. The step is retried no more than the configured limit.
4. Recoverable workflow state is loaded from the latest safe checkpoint.
5. Non-idempotent committed actions are not repeated.
6. If no compliant provider fallback exists, the task fails safely.
7. The user sees a clear task status and safe corrective action.

**Expected outcome:** Provider or worker failures do not trigger duplicated writes, unvalidated execution or false success.

## 14. Essential Business Rules

1. A chat may have no more than one active database connection.
2. Only resource owners or explicitly authorized administrators may access a connection, file, chat, task or result.
3. Database credentials and provider keys must never be sent to an LLM.
4. An AI response is never sufficient authorization for execution.
5. MVP SQL execution is read-only.
6. SQL writes require deterministic validation, exact user confirmation and a transaction.
7. DDL and database-administration operations are rejected in the initial releases.
8. Generated Python must not execute through unrestricted in-process `exec()`.
9. External LLM processing requires applicable user consent.
10. Provider fallback may use only an approved provider covered by the same policy and consent.
11. Sample data should not enter prompts unless required and permitted.
12. Confirmation becomes invalid if the SQL, parameters, connection or relevant schema changes.
13. Large outputs are stored as managed artifacts rather than complete chat messages.
14. A cancelled, timed-out or failed task must not later appear as successful because of a delayed response.
15. Retry logic must not duplicate committed or non-idempotent operations.
16. User-facing errors must not expose credentials, keys, stack traces or sensitive infrastructure details.

## 15. User Expectations

Users should expect:

- Clear identification of the selected database or dataset.
- A clarification question instead of a high-risk assumption.
- Visibility into whether a task is waiting, running, successful, failed or cancelled.
- Bounded result previews with downloadable artifacts where applicable.
- Plain-language explanations of proposed and completed operations.
- Consistent protection of credentials and user-owned data.
- The ability to review relevant task and result history.
- Honest failure states when a provider, database or worker is unavailable.

Users should not assume:

- AI-generated results are always semantically correct.
- IntelliData-AI can bypass source-database permissions.
- Every database supports identical previews, cancellation or row estimates.
- Deleting data from IntelliData-AI automatically deletes data already processed by an external provider.
- A write operation can be undone after a successful commit unless the source database provides a separate recovery mechanism.

## 16. Success Metrics

Product outcome targets require pilot validation. The following metrics define what should be measured before numerical commitments are approved.

| Area | Metric | Initial decision rule |
|---|---|---|
| Activation | Percentage of verified pilot users who successfully connect a database or upload a file | Establish baseline during pilot |
| Core adoption | Percentage of active pilot users completing at least one successful SQL or ETL task | Establish baseline during pilot |
| Task completion | Percentage of valid supported tasks ending successfully | Establish by workflow and connector |
| Clarification quality | Percentage of clarification exchanges that lead to a valid executable task | Establish baseline during pilot |
| SQL safety | Number of prohibited SQL operations reaching execution | Target: zero |
| Authorization | Confirmed cross-user resource-access incidents | Target: zero |
| Secret protection | Confirmed credentials or provider keys exposed in prompts, logs or responses | Target: zero |
| ETL isolation | Confirmed unauthorized network, filesystem or secret access from ETL jobs | Target: zero |
| Reliability | Tasks incorrectly reporting success after failure or cancellation | Target: zero |
| User efficiency | Median time from request submission to usable result | Measure separately for SQL and ETL |
| Result usefulness | Percentage of completed tasks accepted without immediate reformulation | Establish baseline through pilot feedback |
| Performance | Non-AI API latency, task acknowledgement and status-update latency | Validate against provisional SRS targets |
| Retention | Percentage of activated pilot users returning to complete another task | Establish baseline during pilot |

No adoption, retention or revenue targets are committed until the pilot cohort, analytics design and commercial model are approved.

## 17. Dependencies

| Dependency | Product impact |
|---|---|
| FastAPI backend | Required for APIs, authorization and orchestration |
| Next.js web application | Required for user-facing workflows |
| Application database | Required for users, chats, tasks, metadata and audit records |
| Object storage | Required for uploads and large results |
| Background workers | Required for long-running SQL and ETL work |
| Secret management | Required for production credentials and provider keys |
| Transactional email | Required for verification and password reset |
| Database drivers | Required for each supported database adapter |
| SQL parser and dialect support | Required for deterministic validation |
| Isolated ETL runtime | Required before generated Python can be enabled |
| Approved LLM providers | Required for AI workflows |
| Monitoring and logging | Required for investigation and production operations |
| Network policy enforcement | Required for safe external database connectivity |

## 18. Constraints

- The existing repository is a proof of concept and cannot be treated as a secure production backend.
- Existing unrestricted `exec()` behaviour cannot be retained in production.
- LLM-based safety judgement cannot replace deterministic validation.
- Database capabilities vary by vendor, account permissions and storage engine.
- External database latency and availability are outside direct platform control.
- Provider availability, privacy terms and model behaviour may change.
- Schema and conversation context must remain within configured model limits.
- Private database connectivity requires explicit network architecture and security approval.
- Provisional upload, latency, availability and capacity targets require representative testing.
- Production write support cannot ship before confirmation, transaction and audit controls.

## 19. Release Considerations

### 19.1 MVP Release

The MVP should be released only to a controlled pilot cohort. It should default to:

- Read-only database use.
- Approved external LLM providers.
- Explicit external-processing consent.
- Restricted network destinations.
- Bounded file and query limits.
- Declarative ETL operations.
- Detailed task tracing and error capture.

### 19.2 Production Release

General production availability requires:

- Production infrastructure and secret management.
- Backup and recovery procedures.
- Horizontal scaling where required.
- Security testing for authentication, authorization, SSRF and ETL isolation.
- Integration testing for every supported database.
- Accessibility testing of primary workflows.
- Approved retention and privacy policies.
- Validated service and performance targets.
- Operational procedures for failed and stuck tasks.
- Incident response and key-rotation procedures.

### 19.3 Rollout Approach

1. Internal engineering and security testing.
2. Controlled pilot with read-only SQL and limited ETL.
3. Pilot review using activation, completion, safety and usefulness metrics.
4. Hardening of failure recovery, privacy and connector behaviour.
5. Production readiness review.
6. General availability of approved read-only and ETL capabilities.
7. Separate controlled rollout for SQL writes.

## 20. Unresolved Product Decisions

| Decision | Why it remains open |
|---|---|
| Exact MVP database adapter set | TRD OTD-01 selects all four (PostgreSQL, MySQL, SQLite, SQL Server); supporting all four in the first pilot may increase testing and delivery risk |
| Dataset as chat source vs connection only | SRS FR-022 specifies one active DB connection per chat, whereas §7, §13.5 and DESIGN §7 allow selecting either a connection or dataset |
| Private database connectivity model | Requires network and deployment architecture approval |
| Final upload-size limit | The SRS default of 100 MB is provisional |
| Pilot user and workspace limits | Depend on infrastructure sizing |
| Result-retention periods | Require product, privacy and cost decisions |
| External LLM provider list | Requires security, privacy, residency and commercial review |
| Default models by task | Requires quality, cost and latency evaluation |
| Generated Python availability | Depends on completion and validation of the isolated runtime |
| Excel output in MVP | Input support is required; output timing should follow ETL testing |
| MVP Excel sheet behavior | The MVP needs a defined single-sheet rule because multi-sheet selection is Production scope |
| Export limits and formats | Depend on storage and worker capacity |
| SQL write release timing | Depends on proven read-only safety and transactional integration tests |
| Team workspace scope | Current requirements primarily define individual ownership |
| Commercial model | Pricing, quotas and plan limits have not been defined |
| Product analytics tooling | Required before adoption targets can be established |

## 21. Next Steps

1. Confirm the four-adapter MVP set (TRD OTD-01) or narrow it if pilot testing requires.
2. Confirm whether generated Python is excluded from MVP or gated behind the isolated runtime.
3. Approve the controlled pilot audience and operational limits.
4. Select candidate LLM providers for security and privacy review.
5. Approve the private database connectivity approach.
6. Define retention periods for files, chats, results and audit metadata.
7. Convert the approved MVP scope into architecture, epics and acceptance-test plans.
8. Reconcile any approved PRD changes back into `docs/SRS.md` before implementation.

## 22. Document Report

- **File:** `docs/PRD.md`
- **Approximate length:** 620 lines
- **Key sections:** Product vision, problem, goals, target users, core journey, major features, MVP and post-MVP scope, feature priorities, user workflows, business rules, success metrics, dependencies, constraints and release considerations.
- **Primary unresolved decisions:** MVP connector breadth, private database access, generated Python availability, provider selection, retention periods, infrastructure limits, SQL write timing and commercial packaging.