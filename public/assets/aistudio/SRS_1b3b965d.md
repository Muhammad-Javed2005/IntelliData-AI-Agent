# IntelliData-AI Software Requirements Specification

**Target file:** `docs/SRS.md`  
**Document version:** 1.0  
**Status:** Draft for approval  
**Date:** 7 December 2026

## 1. Introduction

### 1.1 Purpose

This Software Requirements Specification defines the functional and non-functional requirements for **IntelliData-AI**, an AI-powered data automation platform.

The platform will allow authenticated users to connect databases, upload structured data files, inspect schemas and datasets, perform natural-language SQL operations, run Python/Pandas-based ETL workflows, and review execution results through a chat-oriented interface.

The requirements are based on the approved Stage 0 analysis of the existing `AI_Data_Agent` repository and the approved product vision. Unless explicitly marked as existing, all requirements describe planned IntelliData-AI functionality.

### 1.2 Product Summary

IntelliData-AI will consist of:

- A Next.js, React, TypeScript and Tailwind CSS web application.
- A FastAPI and Python backend.
- LangGraph-based multi-agent orchestration.
- A persistent application database.
- Support for SQLite, PostgreSQL, MySQL and SQL Server connections.
- Excel, CSV and JSON file processing.
- Natural-language SQL and ETL workflows.
- Deterministic validation and permission controls around AI-generated actions.
- User confirmation before destructive or data-modifying operations.
- Persistent chat, task, result and audit histories.
- Production logging, monitoring, testing and deployment controls.

### 1.3 Intended Audience

This document is intended for:

- Product owners.
- Software architects.
- Frontend and backend engineers.
- AI and data engineers.
- Quality assurance engineers.
- Security reviewers.
- DevOps and platform engineers.

### 1.4 Requirement Language

The term **shall** indicates a mandatory requirement.  
The term **should** indicates a recommended requirement that may be deferred with product approval.  
The term **may** indicates optional behaviour.

Every functional requirement has a unique `FR-xxx` identifier. Every non-functional requirement has a unique `NFR-xxx` identifier. Error-handling requirements use `ER-xxx` identifiers.

Requirements use the following release priorities:

- **MVP:** Required for the controlled internal or pilot release.
- **Production:** Required before general production availability.
- **Future:** Planned after general production availability unless promoted through an approved change.

A Production or Future priority does not permit an unsafe implementation in an earlier release. If an earlier release exposes the related capability, all security, privacy and data-integrity controls required for that capability shall also apply.

Numerical targets marked **Provisional** are initial planning values that have not yet been validated through performance testing, security review, infrastructure sizing or product approval. A provisional target remains testable but may be changed through requirements change control after validation.

## 2. Existing Baseline and Planned System

### 2.1 Existing Repository Baseline

The existing repository is a proof of concept rather than a production platform. The following claims have been checked against the approved Stage 0 source analysis.

| Capability                                                 | Verified baseline status                                                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| LangGraph router between SQL and ETL workflows             | Implemented                                                                                                  |
| Natural-language PostgreSQL query generation               | Implemented at proof-of-concept quality                                                                      |
| PostgreSQL schema discovery                                | Implemented for the configured PostgreSQL database and `public` schema                                       |
| LLM-based SQL safety judgement                             | Implemented, but insufficient as a production execution control                                              |
| PostgreSQL query execution                                 | Implemented without production-grade deterministic validation, permission enforcement or execution isolation |
| API extraction                                             | Implemented for a limited JSON response structure                                                            |
| Local CSV, JSON and Parquet ETL file handling              | Partially implemented; browser upload and managed file storage are absent                                    |
| Pandas transformation generation                           | Implemented                                                                                                  |
| LLM-generated Python execution                             | Implemented through unrestricted in-process `exec()` and unsafe for production                               |
| FastAPI backend                                            | Not implemented                                                                                              |
| Web frontend                                               | Not implemented                                                                                              |
| User authentication and authorization                      | Not implemented                                                                                              |
| Multi-user persistence                                     | Not implemented                                                                                              |
| Managed database connections                               | Not implemented                                                                                              |
| SQLite, MySQL and SQL Server support                       | Not implemented                                                                                              |
| Browser-based Excel, CSV and JSON uploads                  | Not implemented                                                                                              |
| SQL write operations with confirmation                     | Not implemented                                                                                              |
| Separate validation and review agents                      | Not implemented                                                                                              |
| Chat and task history                                      | Not implemented                                                                                              |
| Production observability, automated testing and deployment | Not implemented                                                                                              |

Existing components may be reused only after their security, error handling, configuration, isolation and persistence limitations have been addressed. No planned IntelliData-AI capability shall be represented as implemented solely because it is mentioned in the existing README.

### 2.2 Planned Product Boundary

IntelliData-AI shall provide:

- User authentication and authorization.
- User-owned database connections and uploaded datasets.
- Chat sessions with one active database connection per session.
- Dataset and schema discovery.
- Natural-language SQL planning and execution.
- File transformation and ETL processing.
- AI orchestration, clarification, validation and review.
- Human approval for data-modifying operations.
- Persistent tasks, results and audit records.
- Administrative monitoring and account management.

### 2.3 Out of Scope for the Initial Production Release

The following are outside the initial release unless separately approved:

- Autonomous execution of destructive SQL without confirmation.
- DDL generation or execution, including `DROP`, `TRUNCATE`, `ALTER` and `CREATE`.
- Unrestricted shell or Python execution.
- Unrestricted outbound network access from ETL jobs.
- Unstructured document processing.
- Real-time streaming database replication.
- Database backup and restoration.
- Business intelligence dashboard authoring.
- Automated publishing or sharing of data outside the platform.

## 3. User Roles and Permissions

### 3.1 Registered User

A registered user may:

- Manage their own account and sessions.
- Create and manage their own database connections.
- Upload and process their own files.
- Create chats and select one active connection per chat.
- Submit natural-language SQL and ETL requests.
- Approve or reject proposed write operations.
- Access their own chats, tasks and results.
- Delete their own stored connections, files and histories.

### 3.2 System Administrator

A system administrator may:

- Activate, suspend or review user accounts.
- Inspect system health, task states and security events.
- Configure platform-wide limits and feature availability.
- Configure approved LLM providers, models and fallback policies.
- Cancel failed or excessive jobs.
- Review audit metadata.

Administrators shall not receive plaintext database credentials or LLM provider API keys. Access to user data or query results shall require an explicitly authorized support or security procedure and shall generate an audit event.

### 3.3 Automated Service Roles

The system shall distinguish between:

- Application database access.
- Read-only external database execution.
- Write-enabled external database execution.
- Background task execution.
- Administrative maintenance.

Service roles shall receive only the permissions required for their responsibilities.

## 4. Functional Requirements

### 4.1 Registration, Authentication and Account Management

| ID     | Requirement                                                                                                                                                                                                                |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-001 | The system shall allow a person to register using a unique email address and password.                                                                                                                                     |
| FR-002 | The system shall validate email format and reject registration when the normalized email address is already registered.                                                                                                    |
| FR-003 | The system shall require passwords to contain at least 12 characters and shall enforce a configurable password policy. The 12-character minimum is **Provisional** pending security-policy approval.                       |
| FR-004 | The system shall store passwords using a current adaptive password-hashing algorithm and shall never store or log plaintext passwords.                                                                                     |
| FR-005 | The system shall allow an active user to log in with a registered email address and valid password.                                                                                                                        |
| FR-006 | The system shall issue a short-lived JWT access token and a revocable refresh token after successful authentication. Token lifetimes shall be configurable.                                                                |
| FR-007 | The system shall verify token signature, issuer, audience, expiry and user status before authorizing a protected request.                                                                                                  |
| FR-008 | The system shall support token refresh without requiring the user to resubmit their password.                                                                                                                              |
| FR-009 | The system shall invalidate the relevant refresh token when the user logs out.                                                                                                                                             |
| FR-010 | The system shall reject authentication for suspended or deactivated accounts without disclosing whether the account exists.                                                                                                |
| FR-011 | The system shall allow authenticated users to view and update permitted profile fields.                                                                                                                                    |
| FR-012 | The system shall enforce role-based authorization on every protected backend operation.                                                                                                                                    |
| FR-100 | The system shall send a single-use, time-limited email verification link after registration and after an unverified user requests a replacement link.                                                                      |
| FR-101 | The system shall mark an email address as verified only after validating the verification token, its purpose, its expiry and its association with the user.                                                                |
| FR-102 | The system shall prevent an unverified user from accessing protected data-processing capabilities while allowing login only to complete verification, request a new verification message or manage the unverified account. |
| FR-103 | The system shall provide a password-reset workflow that sends a single-use, time-limited reset link when a request is made for an eligible account.                                                                        |
| FR-104 | After a successful password reset, the system shall invalidate all outstanding password-reset tokens and all existing refresh tokens for that user.                                                                        |

### 4.2 Database Connection Management

| ID     | Requirement                                                                                                                                                                                                                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-013 | The system shall allow a registered user to create connections for SQLite, PostgreSQL, MySQL and SQL Server.                                                                                                                                                                                                  |
| FR-014 | The system shall collect only the connection properties required by the selected database type.                                                                                                                                                                                                               |
| FR-015 | The system shall validate a connection through a test operation before marking it available for use.                                                                                                                                                                                                          |
| FR-016 | A failed connection test shall return a sanitized reason without exposing passwords, raw connection strings or internal stack traces.                                                                                                                                                                         |
| FR-017 | The system shall encrypt database passwords, tokens and sensitive connection parameters at rest.                                                                                                                                                                                                              |
| FR-018 | The system shall not include database credentials in LLM prompts, chat messages, task results or application logs.                                                                                                                                                                                            |
| FR-019 | The system shall allow users to list, rename, retest, update and delete connections they own.                                                                                                                                                                                                                 |
| FR-020 | The system shall record the database type, user-defined name, owner, creation time, last successful test and current status for each connection.                                                                                                                                                              |
| FR-021 | The system shall support SQLite through a user-provided database file stored in an isolated user workspace.                                                                                                                                                                                                   |
| FR-022 | Each chat session shall have no more than one active database connection at a time.                                                                                                                                                                                                                           |
| FR-023 | Changing a chat’s active connection shall require explicit user action and shall be recorded in the chat history.                                                                                                                                                                                             |
| FR-024 | The system shall refuse new operations against a deleted, disabled or unreachable connection.                                                                                                                                                                                                                 |
| FR-025 | The system shall apply configurable connection and query timeouts to external database operations.                                                                                                                                                                                                            |
| FR-105 | Before testing or using an external database connection, the system shall resolve and validate its destination host and shall reject loopback, link-local, multicast, unspecified, cloud-metadata and configured private-network destinations unless an administrator has explicitly allowed the destination. |
| FR-106 | Database connection attempts shall use only approved database protocols and configurable destination ports; user-supplied URL schemes and arbitrary protocol tunnelling shall be rejected.                                                                                                                    |
| FR-107 | The system shall repeat destination validation after DNS resolution and on connection retries to reduce DNS rebinding and hostname-redirection risks.                                                                                                                                                         |
| FR-108 | Database workers shall be subject to outbound network rules that restrict access to the validated database destination and required platform services for the duration of the operation.                                                                                                                      |

### 4.3 File Uploads and Dataset Management

| ID     | Requirement                                                                                                                                                                                                                        |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-026 | The system shall accept Excel (`.xlsx`), CSV and JSON uploads from authenticated users.                                                                                                                                            |
| FR-027 | The system shall validate file extension, detected content type, size and basic structure before processing an upload.                                                                                                             |
| FR-028 | The default maximum upload size shall be 100 MB and shall be configurable by an administrator. The 100 MB default is **Provisional** pending infrastructure and performance testing.                                               |
| FR-029 | Uploaded files shall be stored under generated identifiers in isolated user storage rather than under client-supplied filesystem paths.                                                                                            |
| FR-030 | The system shall reject encrypted, malformed or unsupported files with a specific error category.                                                                                                                                  |
| FR-031 | For Excel files, the system shall discover available worksheets and allow a user to select the worksheet or worksheets to process.                                                                                                 |
| FR-032 | For JSON files, the system shall support top-level arrays of records and shall report when another structure requires user clarification.                                                                                          |
| FR-033 | The system shall preserve the original uploaded file until it expires or the owner deletes it.                                                                                                                                     |
| FR-034 | The system shall allow a user to list, inspect, download and delete files and generated outputs they own.                                                                                                                          |
| FR-109 | The upload interface shall support resumable or chunked transfer for files above a configurable threshold and shall validate the final assembled file before processing.                                                           |
| FR-110 | Dataset profiling and ETL services shall process large CSV, JSON and Excel inputs through streaming, chunked reads or bounded intermediate storage when loading the complete dataset would exceed configured worker memory limits. |

### 4.4 Schema and Dataset Discovery

| ID     | Requirement                                                                                                                                                                                        |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-035 | After a database connection is activated, the system shall discover accessible schemas, tables, views, columns, data types, primary keys and foreign-key relationships supported by that database. |
| FR-036 | Schema discovery shall respect the permissions of the configured database account and shall not attempt to bypass database authorization.                                                          |
| FR-037 | The system shall store a versioned schema snapshot and the time at which it was collected.                                                                                                         |
| FR-038 | The user shall be able to request a schema refresh after the underlying database changes.                                                                                                          |
| FR-039 | The system shall profile uploaded datasets for column names, inferred types, null counts, row counts when practical, and a bounded preview.                                                        |
| FR-040 | Dataset discovery shall identify duplicate column names, invalid headers and inconsistent value types that may prevent reliable processing.                                                        |
| FR-041 | Sample database values shall not be supplied to an LLM unless required for the task and permitted by the applicable data-access policy.                                                            |
| FR-042 | Sensitive sample values supplied to an LLM shall be masked or minimized according to configured data-classification rules.                                                                         |
| FR-043 | Relevant schema or dataset context shall be selected for each agent request instead of including every available table or complete dataset.                                                        |

### 4.5 Multi-Agent Orchestration and Clarification

| ID     | Requirement                                                                                                                                                                                                            |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-044 | The system shall use a main router to classify requests as SQL, ETL, schema or connection assistance, clarification, or unsupported.                                                                                   |
| FR-045 | The orchestration workflow shall include logically separate SQL, ETL, validation and review responsibilities.                                                                                                          |
| FR-046 | Each agent invocation shall receive only the user, session, connection, dataset and schema context required for its task.                                                                                              |
| FR-047 | The router shall not directly execute SQL, generated Python or destructive actions.                                                                                                                                    |
| FR-048 | If a request lacks information required for safe execution, the system shall ask a focused clarification question rather than infer a high-risk value.                                                                 |
| FR-049 | The system shall preserve clarification questions and answers within the originating chat and task context.                                                                                                            |
| FR-050 | The system shall not execute the pending operation until all required clarifications have been resolved.                                                                                                               |
| FR-051 | If an intent cannot be classified with sufficient confidence, the system shall request clarification or report the supported operation types.                                                                          |
| FR-052 | Agent workflow transitions, model configuration identifiers, validation decisions and tool actions shall be traceable by task identifier.                                                                              |
| FR-111 | Each agent invocation shall have a configurable execution timeout and shall fail without triggering downstream execution when the timeout expires.                                                                     |
| FR-112 | Automatic retries shall be limited to a configurable count and shall apply only to failures classified as transient; validation, authorization, policy and user-input failures shall not be retried automatically.     |
| FR-113 | Before retrying an agent step, the system shall verify that the retry cannot duplicate a committed SQL write, ETL output or other non-idempotent side effect.                                                          |
| FR-114 | The orchestration service shall persist recoverable workflow state after significant transitions so an interrupted task can resume from a safe checkpoint or terminate with an explicit failure status.                |
| FR-115 | A cancellation request shall stop pending agent calls and prevent unstarted downstream actions; if an external call cannot be interrupted, its eventual response shall be discarded and shall not authorize execution. |

### 4.6 Natural-Language SQL Operations

| ID     | Requirement                                                                                                                                         |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-053 | The system shall translate an authorized natural-language request into dialect-appropriate SQL for the chat’s active database connection.           |
| FR-054 | The system shall support `SELECT`, `INSERT`, `UPDATE` and `DELETE` operations.                                                                      |
| FR-055 | The initial release shall reject DDL and administrative statements, including `CREATE`, `ALTER`, `DROP`, `TRUNCATE`, `GRANT` and `REVOKE`.          |
| FR-056 | The system shall present generated SQL, operation type, target objects and a plain-language explanation before executing a write operation.         |
| FR-057 | The system shall apply a configurable result-row limit to generated `SELECT` queries unless the user has explicitly requested an authorized export. |
| FR-058 | The SQL generator shall use the active database dialect and discovered schema context.                                                              |
| FR-059 | The system shall reject generated SQL that references inaccessible or nonexistent objects identified by validation.                                 |
| FR-060 | SQL execution shall occur only through the controlled execution service and never directly from an LLM response.                                    |

### 4.7 Validation, Confirmation and Safe Execution

| ID     | Requirement                                                                                                                                                          |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-061 | The system shall parse generated SQL and deterministically identify its statement type before execution.                                                             |
| FR-062 | The system shall reject multiple SQL statements unless the workflow explicitly supports and validates the complete statement set.                                    |
| FR-063 | The validation process shall check operation permissions, referenced objects, prohibited statements, configured row limits and database dialect.                     |
| FR-064 | LLM-based review may supplement but shall not replace deterministic validation.                                                                                      |
| FR-065 | Every `INSERT`, `UPDATE` and `DELETE` operation shall require explicit user confirmation for the exact validated SQL and current parameters.                         |
| FR-066 | For `UPDATE` and `DELETE`, the system shall provide a bounded preview or estimated affected-row count before requesting confirmation when supported by the database. |
| FR-067 | A confirmation shall expire when its configurable validity period ends or when the SQL, parameters, active connection or relevant schema snapshot changes.           |
| FR-068 | A confirmed write shall execute within a transaction and shall roll back if execution fails before commit.                                                           |
| FR-069 | The system shall report execution status, duration, affected-row count and commit or rollback outcome.                                                               |
| FR-070 | The system shall support database-level read-only credentials or sessions for users and connections that do not permit writes.                                       |
| FR-071 | The system shall cancel execution when validation fails, confirmation is rejected or the operation exceeds a configured timeout.                                     |
| FR-072 | The system shall record an audit event for every attempted SQL write, including rejected, cancelled, committed and rolled-back attempts.                             |

### 4.8 ETL and File Processing

| ID     | Requirement                                                                                                                                                                                                                             |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-073 | The system shall allow users to describe transformations for uploaded Excel, CSV and JSON datasets in natural language.                                                                                                                 |
| FR-074 | The ETL agent shall produce a reviewable transformation plan identifying inputs, operations and expected outputs before execution.                                                                                                      |
| FR-075 | Supported transformations shall include column selection, renaming, type conversion, filtering, sorting, deduplication, joins, grouping and aggregation.                                                                                |
| FR-076 | The system shall prefer validated declarative transformation operations over arbitrary generated Python.                                                                                                                                |
| FR-077 | If generated Python/Pandas execution is enabled, it shall run in an isolated environment with restricted imports, no inherited secrets, bounded filesystem access, disabled network access by default, and CPU, memory and time limits. |
| FR-078 | The production system shall not execute LLM-generated code through unrestricted in-process `exec()`.                                                                                                                                    |
| FR-079 | The system shall validate that ETL input files belong to the requesting user and are available before starting a task.                                                                                                                  |
| FR-080 | The system shall validate generated outputs for existence, format readability, row count and expected columns before reporting success.                                                                                                 |
| FR-081 | The system shall support CSV, JSON and Excel outputs; additional output formats may be configured separately.                                                                                                                           |
| FR-082 | Each ETL result shall record input identifiers, transformation plan, output identifier, row counts, warnings, execution time and final status.                                                                                          |
| FR-083 | A failed ETL task shall preserve diagnostic logs and shall not represent partial output as a successful result.                                                                                                                         |

### 4.9 Chat, Task and Result Management

| ID     | Requirement                                                                                                                                                                                   |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-084 | The system shall allow authenticated users to create, rename, list and archive chat sessions.                                                                                                 |
| FR-085 | The system shall persist user messages, assistant responses, clarification exchanges, execution proposals and final outcomes in chronological order.                                          |
| FR-086 | Each executable request shall create a task with a unique identifier and a status of queued, running, awaiting clarification, awaiting confirmation, succeeded, failed, cancelled or expired. |
| FR-087 | Users shall be able to view tasks and results associated with their own chats.                                                                                                                |
| FR-088 | The system shall expose task progress for operations that continue after the initiating HTTP request ends.                                                                                    |
| FR-089 | The system shall allow an authorized user to request cancellation of a queued or running task when the execution engine supports cancellation.                                                |
| FR-090 | Structured query results shall include column metadata, bounded rows, row count information when available and execution metadata.                                                            |
| FR-091 | Large query or ETL outputs shall be stored as managed result artifacts rather than embedded completely in chat messages.                                                                      |
| FR-092 | Result downloads shall require authorization and shall use expiring access links or authenticated streaming.                                                                                  |
| FR-093 | Deleting a chat shall follow the configured retention policy for its messages, tasks, results and audit records.                                                                              |
| FR-094 | Users shall not be able to access another user’s connections, files, chats, tasks or results through identifiers or modified requests.                                                        |

### 4.10 Administration and Audit

| ID     | Requirement                                                                                                                                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-095 | The system shall allow administrators to view service health and aggregate task status without exposing credentials.                                                            |
| FR-096 | The system shall allow administrators to suspend and reactivate user accounts.                                                                                                  |
| FR-097 | The system shall maintain append-only audit records for authentication events, connection changes, file deletion, SQL write attempts, confirmations and administrative actions. |
| FR-098 | Audit records shall include timestamp, actor, action, resource type, resource identifier, outcome and request correlation identifier.                                           |
| FR-099 | Administrators shall be able to configure supported file limits, execution limits, token lifetimes and retention periods within approved boundaries.                            |

### 4.11 LLM Providers, Model Selection and Data Consent

| ID     | Requirement                                                                                                                                                                                                                                                                                                                  |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-116 | The system shall support a configurable registry of approved external or self-hosted LLM providers without requiring source-code changes to switch between registered providers.                                                                                                                                             |
| FR-117 | Each approved provider configuration shall identify permitted models, supported tasks, model capabilities, timeout, retry limit, data-handling classification and enabled status.                                                                                                                                            |
| FR-118 | Model selection shall be policy-driven and shall consider task type, required capabilities, user or workspace policy, data sensitivity, provider availability and configured cost limits.                                                                                                                                    |
| FR-119 | Administrators shall be able to set a default provider and model for each supported task class and disable a provider or model without redeploying the application.                                                                                                                                                          |
| FR-120 | LLM provider API keys shall be encrypted at rest, retrieved only by authorized backend services and excluded from prompts, client responses, task results, traces and logs.                                                                                                                                                  |
| FR-121 | Before user content or connected data is sent to an external LLM provider for the first time, the system shall identify the provider or provider category, the data categories that may be transmitted, the purpose of processing and the applicable retention information, and shall record the user’s affirmative consent. |
| FR-122 | A user shall be able to review and withdraw consent for future transmission to external LLM providers. Withdrawal shall not imply deletion from a provider where data has already been processed, and this limitation shall be disclosed.                                                                                    |
| FR-123 | If required consent is absent or withdrawn, the system shall not send the affected data externally and shall use an approved non-external processing path or report that the requested capability is unavailable.                                                                                                            |
| FR-124 | Before constructing an LLM request, the system shall minimise the transmitted conversation, schema, sample values and file content to the information required for the current task.                                                                                                                                         |
| FR-125 | Provider fallback shall occur only to a provider and model approved for the same task and data classification and covered by the user’s recorded consent; otherwise the task shall fail safely without sending the data to another provider.                                                                                 |
| FR-126 | A future release shall allow an authorized user or workspace administrator to select among approved models where more than one compliant model supports the requested task.                                                                                                                                                  |

### 4.12 Requirement Priorities

The following priorities define the latest release stage by which each requirement shall be satisfied. An MVP is limited to controlled pilot use and is not approved for general production availability.

| Requirement IDs                                                                                       | Priority   |
| ----------------------------------------------------------------------------------------------------- | ---------- |
| FR-001–FR-010, FR-012                                                                                 | MVP        |
| FR-011                                                                                                | Production |
| FR-013–FR-016, FR-018–FR-020, FR-022–FR-025                                                           | MVP        |
| FR-017, FR-021                                                                                        | MVP        |
| FR-026–FR-030, FR-032–FR-034                                                                         | MVP        |
| FR-031                                                                                                | Production |
| FR-035–FR-040, FR-043–FR-051                                                                          | MVP        |
| FR-041–FR-042, FR-052                                                                                 | MVP        |
| FR-053, FR-055, FR-057–FR-064, FR-071                                                                 | MVP        |
| FR-054, FR-056, FR-065–FR-070, FR-072                                                                 | Production |
| FR-073–FR-076, FR-078–FR-080, FR-082–FR-088, FR-090–FR-094                                            | MVP        |
| FR-077, FR-081, FR-089, FR-095–FR-099                                                                 | Production |
| FR-100–FR-118, FR-120–FR-125                                                                          | MVP        |
| FR-119                                                                                                | Production |
| FR-126                                                                                                | Future     |
| ER-001–ER-013                                                                                         | MVP        |
| NFR-001–NFR-006, NFR-009, NFR-011–NFR-013, NFR-015–NFR-019, NFR-023–NFR-027, NFR-029, NFR-031–NFR-040, NFR-041–NFR-043, NFR-045 | MVP |
| NFR-007–NFR-008, NFR-010, NFR-014, NFR-020–NFR-022, NFR-028, NFR-030                              | Production |

An implementation shall not expose a Production or Future capability during MVP unless all requirements necessary to operate that capability securely are also satisfied.

## 5. External Interface Requirements

### 5.1 Web Interface

The web client shall communicate with the backend through versioned HTTPS APIs.

The web interface shall provide access to:

- Registration and authentication.
- Database connection management.
- File uploads and dataset previews.
- Chat sessions.
- Clarification and confirmation requests.
- SQL and ETL task status.
- Query tables and downloadable outputs.
- User-owned task and result history.

Detailed visual design is outside this specification.

### 5.2 Backend API

The backend shall:

- Expose versioned JSON endpoints.
- Use standard HTTP methods and status codes.
- Require authenticated access for protected resources.
- Return a consistent success and error envelope.
- Support multipart uploads.
- Support task status polling and may support Server-Sent Events or WebSockets.
- Assign a correlation identifier to each request.
- publish machine-readable API documentation for supported endpoints.

### 5.3 Database Interfaces

Database adapters shall provide a consistent internal contract for:

- Connection testing.
- Schema discovery.
- Dialect identification.
- Read-only query execution.
- Transactional write execution.
- Rollback.
- Timeout and cancellation where supported.
- Sanitized error mapping.

Database-specific capabilities shall be reported rather than silently emulated when safe equivalence is unavailable.

### 5.4 File and Object Storage

Storage interfaces shall support:

- Streaming uploads and downloads.
- User and workspace isolation.
- Generated object identifiers.
- Content metadata and checksums.
- Configurable retention.
- Deletion and expiry.
- Expiring or authenticated download access.

### 5.5 LLM Interfaces

LLM provider interfaces shall:

- Use the approved provider registry and task-specific model-selection policy.
- Support external and self-hosted providers when approved by configuration.
- Be configurable without source-code changes.
- Retrieve provider API keys only from an approved secret-management mechanism.
- Avoid transmitting secrets, credentials or unnecessary user data.
- Check user consent and data-classification policy before transmitting data externally.
- Apply configured request timeouts and bounded retry limits.
- Use fallback providers only when provider approval, task compatibility, data classification and consent requirements are satisfied.
- Record provider identifier, model identifier, prompt configuration version, usage, latency, fallback event and error category without recording prohibited content.
- Support provider or model replacement without changing domain requirements.
- Treat all generated SQL, code, plans and tool arguments as untrusted input.

## 6. Error Handling Requirements

| ID     | Requirement                                                                                                                                                     |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ER-001 | Every API error shall include a stable error code, user-safe message and correlation identifier.                                                                |
| ER-002 | Validation errors shall identify the invalid field or operation without exposing secrets.                                                                       |
| ER-003 | Authentication, verification and password-reset responses shall not disclose whether a specific email address exists.                                           |
| ER-004 | Database errors shall be translated into connection, authentication, permission, timeout, syntax, constraint or availability categories when identifiable.      |
| ER-005 | Internal stack traces, SQL credentials, LLM API keys, JWT secrets, encryption keys and environment values shall never be returned to clients.                   |
| ER-006 | An LLM timeout, provider failure, retry exhaustion or unavailable compliant fallback shall not cause unvalidated SQL, code or tool arguments to execute.        |
| ER-007 | A failed write transaction shall be rolled back and its rollback status shall be included in the task result.                                                   |
| ER-008 | A partially generated file shall not be offered as a successful output.                                                                                         |
| ER-009 | Retryable failures shall be distinguished from permanent validation, consent, policy or authorization failures.                                                 |
| ER-010 | The system shall preserve enough sanitized diagnostic information to investigate failed tasks.                                                                  |
| ER-011 | If a database destination is rejected by network or SSRF policy, the system shall report a policy error without attempting the prohibited connection.           |
| ER-012 | If resumable upload assembly fails validation, the system shall reject the assembled object and remove or expire incomplete chunks according to storage policy. |
| ER-013 | A cancelled task shall terminate in a cancelled state and shall not later transition to succeeded because of a delayed provider or worker response.             |

## 7. Non-Functional Requirements

### 7.1 Security

| ID      | Requirement                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| NFR-001 | All client-server communication shall use TLS 1.2 or later in production.                                                                                                      |
| NFR-002 | Sensitive credentials and tokens shall be encrypted at rest using centrally managed encryption keys.                                                                           |
| NFR-003 | Authorization shall be enforced server-side for every protected resource and operation.                                                                                        |
| NFR-004 | Production logs shall redact passwords, tokens, connection strings, LLM API keys, encryption keys and configured sensitive fields.                                             |
| NFR-005 | The system shall apply rate limits to authentication, email verification, password reset, connection testing, file upload and agent-execution endpoints.                       |
| NFR-006 | File processing and generated-code execution shall be isolated from the application process and other users’ data.                                                             |
| NFR-007 | Security-relevant dependencies shall be scanned during continuous integration, and releases shall not contain unresolved critical vulnerabilities without documented approval. |
| NFR-008 | JWT signing keys, encryption keys and external provider credentials shall be loaded from a production secret-management mechanism.                                             |
| NFR-009 | The platform shall follow least-privilege access for application, worker, storage and database service accounts.                                                               |
| NFR-010 | Audit records shall be protected from modification by ordinary users.                                                                                                          |
| NFR-041 | Outbound network access from application and worker environments shall be denied by default except for approved destinations and required platform services.                   |
| NFR-042 | Consent records shall be versioned and shall identify the privacy notice, provider policy or processing disclosure accepted by the user.                                       |
| NFR-043 | Data sent to an external LLM provider shall be limited to the minimum content required for the task and shall comply with configured residency and retention restrictions.     |
| NFR-044 | Provider API keys shall be replaceable without source-code changes and without exposing the previous or replacement key to end users.                                          |
| NFR-045 | Security tests shall cover SSRF attempts using loopback addresses, private addresses, encoded addresses, DNS rebinding patterns, redirects and cloud-metadata destinations.    |

### 7.2 Performance

| ID      | Requirement                                                                                                                                                                                                                                              |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-011 | Under normal operating load, 95% of non-AI API requests shall complete within two seconds, excluding file transfer time and external database latency. This target is **Provisional** pending load testing and infrastructure sizing.                    |
| NFR-012 | The system shall acknowledge creation of an asynchronous SQL or ETL task within two seconds under normal operating load. This target is **Provisional** pending load testing.                                                                            |
| NFR-013 | Task status updates shall become visible to the initiating user within five seconds of an internal status change. This target is **Provisional** pending selection of the status-delivery mechanism.                                                     |
| NFR-014 | Schema discovery for up to 1,000 database objects should complete within 30 seconds when the external database responds within its configured timeout. Both numerical values are **Provisional** pending integration testing across supported databases. |
| NFR-015 | The system shall paginate large lists, histories and tabular query results.                                                                                                                                                                              |
| NFR-016 | AI context construction shall apply configurable size limits and include only task-relevant schema and conversation content.                                                                                                                             |

### 7.3 Reliability and Data Integrity

| ID      | Requirement                                                                                                                                                                                                                           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-017 | Confirmed SQL write operations shall be atomic within the capabilities of the target database and storage engine.                                                                                                                     |
| NFR-018 | Task state transitions shall be persisted so that a web-process restart does not incorrectly report a running task as successful.                                                                                                     |
| NFR-019 | Background jobs shall use bounded retries for transient failures and shall avoid duplicate write execution through idempotency controls.                                                                                              |
| NFR-020 | The production service should achieve at least 99.5% monthly availability, excluding approved maintenance and unavailable third-party systems. The 99.5% target is **Provisional** pending service-level and infrastructure approval. |
| NFR-021 | Persisted application data shall be included in documented backup and recovery procedures.                                                                                                                                            |
| NFR-022 | The system shall detect and report lost worker execution, expired confirmations and inaccessible result artifacts.                                                                                                                    |

### 7.4 Scalability

| ID      | Requirement                                                                                                 |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| NFR-023 | Stateless API instances shall support horizontal scaling.                                                   |
| NFR-024 | Long-running SQL, schema discovery and ETL operations shall execute through independently scalable workers. |
| NFR-025 | User files and generated outputs shall use shared object storage in horizontally scaled deployments.        |
| NFR-026 | Concurrency limits shall be configurable globally and per user to prevent resource exhaustion.              |
| NFR-027 | The persistence model shall support multiple simultaneous users without cross-user state leakage.           |

### 7.5 Usability and Accessibility

| ID      | Requirement                                                                                                                                  |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-028 | Destructive-operation confirmations shall identify the operation, database connection, target objects and expected effect in plain language. |
| NFR-029 | Error messages shall state what failed and provide a safe corrective action when one is available.                                           |
| NFR-030 | The web application shall meet WCAG 2.1 Level AA for primary authentication, connection, upload, chat, confirmation and result workflows.    |
| NFR-031 | The interface shall distinguish generated proposals, pending approvals, running tasks, successful results and failed operations.             |
| NFR-032 | Dates and times shall be stored in UTC and displayed using the user’s configured or detected time zone.                                      |

### 7.6 Maintainability, Testing and Observability

| ID      | Requirement                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| NFR-033 | Database-specific behaviour shall be isolated behind adapter interfaces.                                                                                                       |
| NFR-034 | LLM prompts and model configurations shall be versioned and traceable to tasks.                                                                                                |
| NFR-035 | The system shall produce structured logs containing timestamp, severity, service, task identifier and correlation identifier.                                                  |
| NFR-036 | The system shall expose health, readiness and worker-status checks.                                                                                                            |
| NFR-037 | Automated tests shall cover authentication, authorization, connection isolation, SQL validation, confirmation expiry, transaction rollback, file validation and ETL isolation. |
| NFR-038 | Continuous integration shall run formatting, static analysis, tests and dependency-security checks before release.                                                             |
| NFR-039 | Database schema changes for the application database shall use versioned migrations.                                                                                           |
| NFR-040 | Production deployment shall use reproducible container images and externally supplied configuration.                                                                           |

## 8. Data and Retention Requirements

The application shall persist, at minimum:

- Users and roles.
- Refresh-token or session revocation data.
- Database connection metadata and encrypted secrets.
- Chat sessions and messages.
- Uploaded-file metadata.
- Schema snapshots.
- Tasks and state transitions.
- SQL validation and confirmation records.
- Query execution metadata.
- ETL plans and output metadata.
- Result artifact references.
- Audit events.

Retention periods shall be configurable by data category. Deleting a user-owned resource shall remove or render inaccessible its active content while retaining only audit or security records required by the configured policy.

Passwords, raw JWT signing secrets and plaintext database credentials shall not be stored in chat, task or audit records.

## 9. Major Feature Acceptance Criteria

### AC-01: Registration and Login

**Given** an unregistered email and a policy-compliant password,  
**when** a person registers,  
**then** the system creates an unverified user without storing the plaintext password and sends a time-limited verification link.

**Given** a valid, unused verification token,  
**when** the user follows the verification link,  
**then** the system marks the associated email address as verified.

**Given** valid credentials for an active, verified account,  
**when** the user logs in,  
**then** the system returns a valid access token and refresh mechanism.

**Given** an expired, modified or revoked token,  
**when** it is used on a protected endpoint,  
**then** the system denies access.

### AC-02: Database Connection Management

**Given** valid connection details for each supported database type,  
**when** the owner tests the connection,  
**then** the system reports success and stores encrypted connection data.

**Given** invalid credentials,  
**when** the connection is tested,  
**then** the system returns a sanitized authentication error and does not expose the submitted password.

**Given** a prohibited local, private, metadata or otherwise restricted destination,  
**when** a connection test is requested,  
**then** the system rejects it before establishing a network connection unless an approved destination exception applies.

**Given** two users,  
**when** one requests the other’s connection identifier,  
**then** access is denied without exposing connection details.

### AC-03: One Active Connection per Chat

**Given** a chat with database connection A active,  
**when** the user activates connection B,  
**then** B becomes the only active connection and the change is recorded.

**Given** no active database connection,  
**when** the user requests SQL execution,  
**then** the system asks the user to select a connection and does not generate executable SQL.

### AC-04: File Upload and Discovery

**Given** a valid CSV, JSON or `.xlsx` file within the configured size limit,  
**when** it is uploaded,  
**then** the system stores it under a generated identifier and produces dataset metadata.

**Given** a file above the chunking threshold,  
**when** the upload is interrupted and resumed,  
**then** the system assembles and validates the chunks without requiring a complete restart.

**Given** an unsupported or malformed file,  
**when** it is uploaded,  
**then** the system rejects it with a specific safe error and starts no ETL task.

### AC-05: Clarification Workflow

**Given** a request such as “update the customer record” without identifying the customer or fields,  
**when** the router evaluates it,  
**then** the system asks a focused clarification question and creates no executable write.

**Given** a complete answer to the clarification,  
**when** the workflow resumes,  
**then** it uses the answer within the original task and chat context.

### AC-06: Safe SELECT Execution

**Given** a natural-language analytical request and an active read-capable connection,  
**when** the generated SQL passes deterministic validation,  
**then** the system executes a single dialect-valid `SELECT` with the configured row limit.

**Given** generated SQL containing multiple statements or a prohibited operation,  
**when** validation runs,  
**then** execution is rejected before reaching the target database.

### AC-07: Confirmed SQL Write

**Given** a valid `UPDATE` or `DELETE` request,  
**when** validation succeeds,  
**then** the user sees the exact SQL, target objects and expected affected rows before execution.

**Given** the user rejects or does not confirm the operation,  
**then** no write is executed.

**Given** the user confirms an unchanged, unexpired proposal,  
**when** execution succeeds,  
**then** the transaction commits and the result reports the affected rows.

**Given** execution fails,  
**then** the transaction rolls back and the audit history records the failure and rollback outcome.

### AC-08: ETL Processing

**Given** an owned input dataset and a supported natural-language transformation,  
**when** the ETL task runs,  
**then** the system executes a validated plan in an isolated worker and validates the output.

**Given** an input too large for configured worker memory,  
**when** processing begins,  
**then** the service uses chunked, streaming or bounded intermediate processing rather than loading the complete dataset into memory.

**Given** generated code attempts unauthorized network, secret, shell or filesystem access,  
**when** it executes in the restricted environment,  
**then** the operation is blocked and the task fails safely.

### AC-09: History and Results

**Given** a completed SQL or ETL task,  
**when** the owner opens its chat or task history,  
**then** the system displays its request, status, timing and authorized result metadata.

**Given** another user requests the task or result identifier,  
**then** the system denies access.

### AC-10: Auditability

**Given** a login, connection change, file deletion, SQL write proposal, confirmation, consent change or administrative action,  
**when** it occurs,  
**then** an audit event records the actor, action, resource, outcome, timestamp and correlation identifier without recording secrets.

### AC-11: Password Reset

**Given** a password-reset request for any email address,  
**when** the request is submitted,  
**then** the public response does not reveal whether the account exists.

**Given** a valid, unused and unexpired reset token,  
**when** a compliant new password is submitted,  
**then** the password is changed and existing refresh tokens are invalidated.

**Given** a reused, modified or expired reset token,  
**when** reset is attempted,  
**then** the system rejects the request without changing the password.

### AC-12: LLM Consent and Privacy

**Given** a task that requires sending user content or connected data to an external LLM provider,  
**when** no applicable consent is recorded,  
**then** the system presents the required disclosure and transmits no data until affirmative consent is recorded.

**Given** the user withdraws external-provider consent,  
**when** a later task requires external processing,  
**then** the system uses an approved non-external path or reports that the capability is unavailable.

### AC-13: Provider Selection and Fallback

**Given** that the selected provider fails,  
**when** the fallback policy is evaluated,  
**then** fallback occurs only to an enabled provider and model approved for the same task, data classification and recorded consent.

**Given** that no compliant fallback exists,  
**then** the task fails safely and no data is transmitted to an unapproved provider.

### AC-14: Agent Retry, Recovery and Cancellation

**Given** a transient provider failure,  
**when** retry is permitted,  
**then** the system performs no more than the configured retry count and records each attempt.

**Given** a task containing a committed non-idempotent action,  
**when** a worker or provider failure occurs afterward,  
**then** recovery does not repeat the committed action.

**Given** a cancellable task,  
**when** the owner requests cancellation,  
**then** pending steps are stopped and delayed provider responses cannot transition the task to succeeded.

### AC-15: Baseline Separation

**Given** a capability marked as planned in this specification,  
**when** implementation status is reported,  
**then** it is not described as implemented unless executable source, configuration and tests demonstrate that capability outside the proof-of-concept baseline.

## 10. Requirements Traceability Summary

| Product capability                              | Primary requirements             |
| ----------------------------------------------- | -------------------------------- |
| Registration and JWT authentication             | FR-001–FR-012                    |
| Email verification and password reset           | FR-100–FR-104                    |
| Database connection management                  | FR-013–FR-025                    |
| Database network and SSRF protection            | FR-105–FR-108, NFR-041, NFR-045  |
| Excel, CSV and JSON processing                  | FR-026–FR-034                    |
| Chunked upload and large-file processing        | FR-109–FR-110                    |
| Schema and dataset discovery                    | FR-035–FR-043                    |
| Agent orchestration and clarification           | FR-044–FR-052                    |
| Agent timeout, retry, recovery and cancellation | FR-111–FR-115                    |
| Natural-language SQL                            | FR-053–FR-060                    |
| Validation and safe execution                   | FR-061–FR-072                    |
| Python/Pandas ETL                               | FR-073–FR-083                    |
| Chat, tasks and results                         | FR-084–FR-094                    |
| Administration and audit                        | FR-095–FR-099                    |
| LLM providers and model selection               | FR-116–FR-120, FR-125–FR-126     |
| LLM consent and privacy                         | FR-121–FR-125, NFR-042–NFR-043   |
| Security                                        | NFR-001–NFR-010, NFR-041–NFR-045 |
| Performance                                     | NFR-011–NFR-016                  |
| Reliability                                     | NFR-017–NFR-022                  |
| Scalability                                     | NFR-023–NFR-027                  |
| Usability                                       | NFR-028–NFR-032                  |
| Maintainability and operations                  | NFR-033–NFR-040                  |
| Error handling                                  | ER-001–ER-013                    |
| Release priorities                              | Section 4.12                     |

## 11. Assumptions and Dependencies

- Users have permission to connect to and operate on the databases they configure.
- Effective SQL privileges remain constrained by the target database account.
- External database availability and performance are outside IntelliData-AI’s direct control.
- LLM providers may fail or time out; such failures must fail closed before execution.
- Production operation depends on an application database, object storage, background-job infrastructure, transactional email delivery and secret management.
- Arbitrary generated code will not be considered safe merely because an LLM reviewed it.
- SQL dialect differences will be handled through database adapters and dialect-aware validation.
- Exact deployment topology, visual design and provider selection will be defined in architecture and design documentation.
- Private database access, if required, will use explicitly approved network paths such as controlled allowlists, private connectivity or a separately reviewed connector; unrestricted access to private network ranges is not assumed.
- Provider privacy disclosures, data residency restrictions and retention terms will be reviewed before a provider is approved.
- The MVP, Production and Future assignments in Section 4.12 are the proposed release boundaries and remain subject to product, engineering and security approval.
- Provisional password, upload, latency, schema-discovery and availability targets remain unresolved until validated through security review, capacity planning and representative testing.

## 12. Risks Requiring Design Approval

| Risk                                                   | Required control                                                 |
| ------------------------------------------------------ | ---------------------------------------------------------------- |
| AI-generated SQL modifies unintended rows              | Deterministic validation, preview, confirmation and transactions |
| Generated Python accesses system resources             | Isolated execution with strict resource and access controls      |
| Sensitive database data enters LLM prompts             | Context minimization, masking and policy enforcement             |
| Stored external credentials are compromised            | Encryption, secret separation, redaction and key management      |
| Duplicate write after worker retry                     | Idempotency controls and persisted execution state               |
| Cross-user resource access                             | Server-side ownership checks on every resource operation         |
| Large schemas exceed model context                     | Relevant-schema retrieval and bounded context construction       |
| Target database lacks reliable affected-row estimation | Explicit warning and stricter confirmation before execution      |
| Multi-database dialect inconsistencies                 | Adapter-specific generation, validation and integration tests    |

## 13. Next Steps

1. The product owner shall approve the MVP, Production and Future priority assignments.
2. The security reviewer shall approve the SQL write, credential-storage, SSRF, network-egress and ETL-isolation requirements.
3. The privacy owner shall approve the external LLM consent, provider disclosure, data-minimisation, residency and retention controls.
4. Engineering shall validate the provisional password, upload, latency, schema-discovery and availability targets.
5. Engineering shall convert the approved requirements into system architecture, threat-model and data-model documentation.
6. QA shall derive test cases from all functional, error-handling and non-functional requirements, including the expanded acceptance criteria.
7. Any changed requirement shall receive a versioned update before implementation begins.
