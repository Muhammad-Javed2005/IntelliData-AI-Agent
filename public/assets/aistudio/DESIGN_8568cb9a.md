# IntelliData-AI — Complete UI/UX Design Specification

**Target:** `docs/DESIGN.md`  
**Version:** 2.0  
**Status:** Implementation Specification  
**Purpose:** Complete frontend visual and interaction specification  
**Scope:** All application pages, components, themes, responsive layouts and user workflows

---

# 1. Design Vision

IntelliData-AI is a professional AI-powered data analytics and automation platform.

The interface must communicate:
- Intelligence and technical sophistication.
- Reliability and security.
- Professional data management.
- Simplicity despite complex AI workflows.
- Clear visibility into database operations and AI-generated actions.

The frontend must look like a polished, production-grade SaaS application, not a basic CRUD dashboard.

## 1.1 Visual Direction

Use a modern enterprise SaaS design inspired by professional analytics and developer platforms.

Visual characteristics:
- Clean, structured layouts.
- Layered surfaces and subtle colour variations.
- Carefully controlled gradients.
- Professional typography.
- Consistent card and table systems.
- Clear visual hierarchy.
- Subtle animations and transitions.
- High-quality dark and light themes.
- Generous but efficient spacing.

Avoid:
- Plain white pages with unstyled text.
- Completely black backgrounds.
- Excessive gradients.
- Excessive shadows and glowing effects.
- Oversized headings and unnecessarily large cards.
- Random colours between pages.
- Generic empty screens.
- Decorative elements that reduce readability.

## 1.2 Design Priorities

1. Usability and clarity.
2. Professional visual quality.
3. Consistency across all pages.
4. Responsive behaviour.
5. Accessibility.
6. Performance and maintainability.

---

# 2. Application Architecture and Navigation

## 2.1 Main Application Shell

All authenticated workspace pages use a consistent application shell.

Layout:

- Left sidebar: primary navigation.
- Top header: page context, global actions, task indicator, theme control and profile.
- Main content: page-specific content.
- Optional right drawer: task details, contextual information or chat-related panels.

### Desktop Layout

| Element | Specification |
|---|---|
| Sidebar width | 252px |
| Collapsed sidebar | 76px |
| Top header height | 68px |
| Main content max-width | 1440px |
| Main content padding | 32px |
| Card gap | 20px |
| Page header bottom spacing | 24px |

### Sidebar Navigation

**Workspace**
- Home
- Chats
- Connections
- Datasets
- Tasks

**Management**
- Settings
- Admin (authorized administrators only)

Sidebar requirements:
- IntelliData-AI logo and product name.
- Clearly highlighted active navigation item.
- Consistent icons and labels.
- Tooltips in collapsed mode.
- Smooth collapse/expand animation.
- User profile section at the bottom.
- Mobile drawer with overlay.

The Admin navigation item must only appear for authorized administrators.

## 2.2 Top Header

The header includes:
- Current page title or breadcrumb.
- Global task indicator.
- Notifications area if supported.
- Light/dark theme toggle.
- User avatar and profile dropdown.

The task indicator displays the count of running and awaiting-confirmation tasks. Clicking it opens the task drawer or task list.

## 2.3 Navigation Rules

| Route | Page |
|---|---|
| `/login` | Login |
| `/register` | Registration |
| `/verify-email` | Email verification |
| `/forgot-password` | Password reset request |
| `/reset-password` | Password reset |
| `/` | Dashboard |
| `/chats` | Chat history |
| `/chats/[id]` | Chat workspace |
| `/connections` | Connection list |
| `/connections/new` | Create connection |
| `/connections/[id]` | Connection details |
| `/connections/[id]/schema` | Schema explorer |
| `/datasets` | Dataset list |
| `/datasets/upload` | Dataset upload |
| `/datasets/[id]` | Dataset details |
| `/tasks` | Task list |
| `/tasks/[id]` | Task details |
| `/settings` | Account settings |
| `/admin` | Admin dashboard |

Routes must be reconciled with the existing Next.js route structure. Avoid conflicting route groups or duplicate resolved paths.

---

# 3. Design System and Visual Tokens

## 3.1 Colour System

Use semantic design tokens rather than hardcoded colours inside components.

### Light Theme

| Token | Colour | Usage |
|---|---|---|
| Background | `#F5F7FB` | Application background |
| Surface | `#FFFFFF` | Main cards |
| Surface Secondary | `#F1F5F9` | Secondary panels |
| Surface Elevated | `#FFFFFF` | Dialogs and dropdowns |
| Primary | `#4F46E5` | Main actions |
| Primary Hover | `#4338CA` | Primary hover |
| Secondary | `#0EA5E9` | Secondary accents |
| Accent | `#8B5CF6` | AI-related highlights |
| Text Primary | `#111827` | Main text |
| Text Secondary | `#64748B` | Secondary text |
| Text Muted | `#94A3B8` | Supporting text |
| Border | `#E2E8F0` | Standard borders |
| Success | `#16A34A` | Success states |
| Warning | `#D97706` | Warning states |
| Danger | `#DC2626` | Errors and destructive actions |
| Info | `#0284C7` | Information states |

### Dark Theme

| Token | Colour | Usage |
|---|---|---|
| Background | `#0B1020` | Application background |
| Surface | `#111827` | Main cards |
| Surface Secondary | `#182235` | Secondary panels |
| Surface Elevated | `#202C40` | Dialogs and dropdowns |
| Primary | `#818CF8` | Main actions |
| Primary Hover | `#A5B4FC` | Primary hover |
| Secondary | `#38BDF8` | Secondary accents |
| Accent | `#A78BFA` | AI-related highlights |
| Text Primary | `#F8FAFC` | Main text |
| Text Secondary | `#CBD5E1` | Secondary text |
| Text Muted | `#94A3B8` | Supporting text |
| Border | `#273449` | Standard borders |
| Success | `#4ADE80` | Success states |
| Warning | `#FBBF24` | Warning states |
| Danger | `#F87171` | Errors and destructive actions |
| Info | `#38BDF8` | Information states |

All semantic colours must maintain sufficient contrast in both themes.

## 3.2 Gradients

Use gradients selectively.

Approved gradients:

- Primary: Indigo `#4F46E5` to Violet `#8B5CF6`.
- AI Accent: Blue `#2563EB` to Purple `#9333EA`.
- Success: Emerald `#059669` to Teal `#0D9488`.
- Dashboard decoration: very subtle indigo and blue radial gradients.

Usage:
- Primary CTA buttons.
- AI assistant identity accents.
- Selected highlights.
- Dashboard decorative background accents.
- Small visual emphasis areas.

Do not apply large saturated gradients to every card or every page.

## 3.3 Typography

Use:
- Inter for primary application typography.
- JetBrains Mono for SQL, code, identifiers and technical output.

| Element | Size | Weight | Line height |
|---|---:|---:|---:|
| Page title | 30px | 700 | 38px |
| Section title | 22px | 650 | 30px |
| Card title | 16px | 600 | 24px |
| Large metric | 30px | 700 | 36px |
| Body | 14px | 400 | 22px |
| Chat message | 15px | 400 | 25px |
| Secondary text | 13px | 400 | 20px |
| Labels | 13px | 500 | 18px |
| Button text | 14px | 600 | 20px |
| Table text | 13px | 400 | 20px |
| SQL/code | 13px | 400 | 21px |

Typography rules:
- Use consistent heading hierarchy.
- Avoid oversized headings.
- Avoid very small secondary text.
- Maintain readable line lengths.
- Use JetBrains Mono for technical content only.

## 3.4 Spacing Scale

Use a 4px base spacing system.

| Token | Value |
|---|---:|
| 1 | 4px |
| 2 | 8px |
| 3 | 12px |
| 4 | 16px |
| 5 | 20px |
| 6 | 24px |
| 8 | 32px |
| 10 | 40px |
| 12 | 48px |
| 16 | 64px |

Page padding:
- Desktop: 32px.
- Tablet: 24px.
- Mobile: 16px.

## 3.5 Component Dimensions

| Component | Specification |
|---|---|
| Primary button | 40px height |
| Compact button | 32px height |
| Large CTA | 44px height |
| Input | 42px height |
| Select | 42px height |
| Textarea | Minimum 100px |
| Standard card padding | 20px |
| Compact card padding | 16px |
| Large card padding | 24px |
| Standard card radius | 12px |
| Large panel radius | 16px |
| Input radius | 8px |
| Button radius | 8px |
| Dialog radius | 16px |
| Sidebar navigation item | 42px height |
| Avatar | 36px standard |
| Icon | 18–20px standard |

Use consistent dimensions throughout the application.

## 3.6 Borders and Shadows

Light theme:
- Standard border: `1px solid #E2E8F0`.
- Card shadow: `0 2px 8px rgba(15, 23, 42, 0.04)`.
- Elevated shadow: `0 12px 32px rgba(15, 23, 42, 0.10)`.

Dark theme:
- Prefer subtle border contrast.
- Use restrained shadows.
- Avoid excessive glowing effects.

Card hover:
- Slight border colour enhancement.
- Small elevation change.
- No dramatic movement.

---

# 4. Theme System

Both Light Mode and Dark Mode are mandatory for the first frontend release.

## 4.1 Theme Behaviour

- Theme toggle available in the application header and settings.
- Three preferences: Light, Dark and System.
- Persist the user's explicit preference.
- System mode follows operating-system preference.
- Theme applies consistently to all routes and components.
- Switching themes must not reload the page.

## 4.2 Technical Requirements

- Use a single shared theme provider or equivalent centralized mechanism.
- Initialize theme safely before visual rendering where appropriate.
- Avoid server/client HTML hydration mismatches.
- Prevent visible theme flashing.
- Use CSS variables for all theme-dependent colours.
- Avoid independent theme state inside individual components.
- Test initial loading, refresh, route navigation and theme switching.

## 4.3 Theme Appearance

Light mode:
- Soft neutral background.
- White cards.
- Indigo/blue accent colours.
- Subtle shadows.

Dark mode:
- Deep navy background, not pure black.
- Elevated slate/navy cards.
- Bright but controlled accent colours.
- Clear text and border contrast.

---

# 5. Motion and Interaction System

Animations must make the interface feel polished without reducing performance.

## 5.1 Motion Tokens

| Motion | Duration |
|---|---:|
| Button hover | 150ms |
| Card hover | 180ms |
| Dropdown | 160ms |
| Dialog entry | 200ms |
| Sidebar collapse | 220ms |
| Drawer | 240ms |
| Page transition | 180ms |
| Toast | 200ms |

Use ease-out for entrances and ease-in-out for state transitions.

## 5.2 Approved Animations

- Sidebar width transition.
- Dropdown fade and slight vertical movement.
- Dialog fade and scale.
- Drawer slide-in.
- Button hover and active feedback.
- Card hover elevation.
- Skeleton shimmer.
- Upload progress.
- Task progress indicators.
- Toast entrance and dismissal.
- Theme transition.

## 5.3 Motion Restrictions

- Avoid continuous decorative animations.
- Avoid unnecessary bouncing.
- Avoid excessive parallax.
- Do not animate large page sections unnecessarily.
- Respect `prefers-reduced-motion`.
- Keep animations performant and lightweight.

---

# 6. Reusable Component Library

Create a consistent shared component system.

## 6.1 Buttons

Variants:
- Primary.
- Secondary.
- Outline.
- Ghost.
- Danger.
- Icon-only.

States:
- Default.
- Hover.
- Focus.
- Active.
- Loading.
- Disabled.

Rules:
- Clear action labels.
- Consistent heights and spacing.
- Accessible names for icon-only buttons.
- Loading state prevents duplicate submissions.

## 6.2 Cards

Variants:
- Default.
- Metric.
- Connection.
- Dataset.
- Task.
- AI proposal.
- Result.
- Warning.
- Error.

Cards must have consistent padding, radius, border, typography and spacing.

## 6.3 Form Components

- Input.
- Password input.
- Textarea.
- Select.
- Combobox.
- Segmented control.
- Checkbox.
- Radio.
- File dropzone.
- Form field wrapper.

Every field supports:
- Label.
- Optional hint.
- Validation error.
- Disabled state.
- Required indicator.

## 6.4 Status Badges

Task statuses:
- Queued.
- Running.
- Awaiting clarification.
- Awaiting confirmation.
- Succeeded.
- Failed.
- Cancelled.
- Expired.

Connection statuses:
- Untested.
- Available.
- Error.
- Disabled.

Status must always include readable text, not colour alone.

## 6.5 Other Components

- DataTable.
- CodeBlock.
- Dialog.
- Sheet.
- Dropdown.
- Tooltip.
- Toast.
- EmptyState.
- Skeleton.
- ProgressBar.
- Tabs.
- Breadcrumb.
- Avatar.
- Pagination.
- ConfirmationCard.
- ConsentCard.
- Stepper.
- SearchInput.

---

# 7. Authentication Screens

Authentication uses a separate, full-screen layout without the workspace sidebar.

## 7.1 Shared Layout

- Centered authentication card.
- Maximum width: 440px.
- Page background uses subtle brand gradients.
- Product logo above the form.
- Clear page heading and supporting text.
- Consistent form spacing.
- Full-width primary submit button.
- Footer links where applicable.

## 7.2 Login

Fields:
- Email.
- Password.
- Show/hide password.
- Forgot password link.

Actions:
- Sign in.
- Navigate to registration.

Behaviour:
- Inline validation.
- Loading state.
- Generic invalid-credentials message.
- Unverified users receive the appropriate verification notice.

## 7.3 Registration

Fields:
- Email.
- Password.
- Confirm password.

Include:
- Password policy hint.
- Password visibility control.
- Inline errors.
- Loading state.

Successful registration leads to the check-email screen, not automatic login.

## 7.4 Email Verification

Display:
- Verification progress.
- Success state.
- Expired-token state.
- Resend verification action.
- Continue to login action.

## 7.5 Forgot Password

- Email field.
- Submit button.
- Generic response regardless of whether an account exists.
- Return-to-login link.

## 7.6 Reset Password

- New password.
- Confirm password.
- Password policy.
- Success state.
- Notice that other sessions have been signed out where supported.

## 7.7 Consent Screen

Display provider information, data categories, processing purpose and retention details.

Actions:
- Agree.
- Not now.

Declining must not falsely imply that the entire application is unavailable. AI requests should display the appropriate consent-required state.

---

# 8. Dashboard / Home

Dashboard is the primary landing page after login.

## 8.1 Page Header

Title: `Overview`

Supporting text: `Manage your data connections, datasets and AI workflows.`

Actions:
- New Chat.
- Add Connection.
- Upload Dataset.

## 8.2 Summary Cards

Three primary metric cards:

### Connections
- Total connections.
- Available connections.
- Error indicator.
- Database icon.

### Datasets
- Total datasets.
- Expiring soon count where available.
- Dataset icon.

### Tasks
- Running tasks.
- Awaiting confirmation count.
- Task icon.

Card design:
- 20px padding.
- 12px radius.
- Subtle border and shadow.
- Small icon container with tinted background.
- 30px metric.
- Supporting label.
- Optional status indicator.

## 8.3 Main Dashboard Content

Desktop layout:
- Recent Chats: approximately 60% width.
- Quick Actions / Recent Activity: approximately 40% width.

Recent Chats:
- Chat title.
- Active source.
- Last message.
- Updated time.
- Open chat action.

Quick Actions:
- Connect database.
- Upload dataset.
- Start new chat.
- View tasks.

Recent Activity:
- Connection events.
- Upload events.
- Task completion/failure events.

## 8.4 Empty Dashboard

For new users show a professional onboarding panel:

1. Connect a database or upload a file.
2. Start an AI chat.
3. Review proposals and results.

Include one clear primary action.

No fake statistics or invented activity.

---

# 9. Chat History Page

Route: `/chats`

## 9.1 Layout

- Page heading: Chats.
- Search input.
- New Chat button.
- Recent chat list/table.

Each item:
- Chat title.
- Source name and type.
- Last message preview.
- Last updated time.
- Task status where relevant.
- Context menu.

Actions:
- Open.
- Rename.
- Delete, subject to confirmation.

## 9.2 States

- Empty chat history.
- Loading skeleton.
- Search no-results state.
- API error with retry.

---

# 10. AI Chat Workspace

The chat workspace is one of the most important product screens.

It must receive special attention during frontend implementation.

## 10.1 Desktop Layout

Three logical regions:

1. Main conversation area.
2. Optional contextual panel.
3. Persistent composer.

Recommended dimensions:
- Conversation max-width: 900px.
- Main horizontal padding: 32px.
- Composer max-width: 900px.
- Composer minimum height: 56px.
- Header height: 64px.

Do not make the chat content unnecessarily narrow or excessively wide.

## 10.2 Chat Header

Display:
- Chat title.
- Source selector.
- Source type and connection status.
- Task indicator.
- Chat actions.

Source selector options:
- Available database connections.
- Available datasets.

With no selected source:
- Disable the composer.
- Show `Select a connection or dataset to begin`.

Changing source inserts a system message into the conversation.

## 10.3 Message Types

### User Message
- Right aligned.
- Clear message container.
- User avatar where appropriate.

### Assistant Message
- Left aligned.
- Readable text width.
- Support formatted Markdown and code.

### Clarification
- Distinct highlighted card.
- Clear question.
- Quick-reply chips.
- Free-text response.

### Proposal Card
Display:
- Operation type.
- Target objects.
- Plain-language explanation.
- SQL or ETL plan preview.
- Expand/collapse action.
- Status badge.
- Elapsed time.
- Cancel action where supported.

### Result Card
Display:
- Result summary.
- Number of rows.
- Truncation warning.
- Inline preview.
- Open result.
- Export action.

### System Notice
Use a subtle information surface for source changes, task events and system messages.

## 10.4 Composer

- Multi-line input.
- Enter sends.
- Shift+Enter inserts newline.
- Send button.
- Clear disabled state.
- Character or input limits when configured.

Disable the composer while a task in the same chat is running or awaiting confirmation, following the one-run-per-chat rule.

## 10.5 Optional Context Panel

When space permits, show:
- Active source details.
- Selected tables or dataset columns.
- Relevant schema information.
- Current task information.

On narrow screens, show this as a drawer.

---

# 11. Database Connections

Route: `/connections`

## 11.1 Connection List

Header:
- Title: Connections.
- Supporting description.
- Add Connection action.

Connection cards or table rows display:
- Connection name.
- Database type.
- Host information, safely masked.
- Status.
- Last tested.
- Actions.

Actions:
- Test.
- Edit.
- View details.
- Schema.
- Delete.

Provide search and filtering where supported.

## 11.2 Create Connection

Form layout:
- Main form card.
- Database type selector.
- Type-specific fields.
- Test connection action.
- Save action.

Supported types:
- PostgreSQL.
- MySQL.
- SQL Server.
- SQLite.

For SQLite:
- Display owned file upload/picker rather than host fields.

Form behaviour:
- Validate fields.
- Show loading while testing.
- Show sanitized error categories.
- Enable Save only after a successful test, according to backend rules.
- Never expose passwords.

## 11.3 Edit Connection

- Pre-fill non-secret fields.
- Password field shows masked placeholder.
- Provide explicit Replace action.
- Never retrieve or display existing secret values.

## 11.4 Connection Details

Display:
- Name.
- Database type.
- Sanitized host information.
- Status.
- Last successful test.
- Schema information.
- Associated chats where available.

## 11.5 Schema Explorer

Two-pane layout.

Left:
- Schema tree.
- Tables.
- Views.
- Expand/collapse controls.
- Column counts.

Right:
- Selected object details.
- Column name.
- Data type.
- Nullable.
- Primary key / foreign key indicators.

Header:
- Snapshot version.
- Captured timestamp.
- Refresh schema action.

Refresh creates a discovery task and shows its status.

## 11.6 Delete Confirmation

- Require typing the connection name.
- Explain consequences.
- Display affected chats where available.
- Require deliberate confirmation.

---

# 12. Datasets and File Upload

## 12.1 Dataset List

Route: `/datasets`

Display:
- Dataset name.
- File type.
- Rows.
- Columns.
- Upload date.
- Expiration.
- Actions.

Actions:
- Open.
- Use in chat.
- Download.
- Delete.

Include search, filtering, loading and empty states.

## 12.2 Upload Page

Supported formats:
- CSV.
- JSON.
- XLSX.

Dropzone:
- Large but proportionate upload panel.
- Upload icon.
- Accepted file types.
- Configured maximum size.
- Browse files action.

Upload states:
- Idle.
- Drag over.
- Uploading.
- Paused.
- Resuming.
- Completed.
- Failed.
- Cancelled.

Each file has:
- File name.
- Size.
- Progress percentage.
- Pause/resume.
- Cancel.

Use resumable uploads where backend support exists.

## 12.3 Validation Feedback

Specific error messages:
- Unsupported format.
- Malformed structure.
- Encrypted file.
- File too large.
- Invalid record structure.

## 12.4 Dataset Details

Header:
- Dataset name.
- File type.
- Row count.
- Column count.
- Upload date.
- Expiration.

Column profile:
- Name.
- Inferred type.
- Null percentage.
- Distinct estimate.
- Warnings.

Preview:
- First 100 rows where supported.
- Sticky header.
- Horizontal scrolling.
- Truncated long values.

Actions:
- Use in chat.
- Download.
- Delete.

Duplicate or invalid column names display an amber warning banner.

---

# 13. SQL Review and Results

## 13.1 SQL Code Block

- Read-only.
- Syntax highlighted.
- Database dialect label.
- Copy button.
- Wrap toggle.
- Expand/collapse.

Use JetBrains Mono.

Editable SQL is not included unless separately approved and supported by security validation.

## 13.2 Result Viewer

Display:
- Full-page or drawer result viewer.
- Virtualized table.
- Sticky column header.
- Column type information.
- Cursor pagination.
- Row count when available.
- Execution duration.
- Export action.

Values longer than 200 characters may be truncated with a way to inspect the full value.

## 13.3 Write Confirmation

Write confirmation is a critical security interaction.

The confirmation card/dialog must show:
- Operation type.
- Database name.
- Target table.
- Plain-language explanation.
- Estimated affected rows where available.
- Exact SQL in an expandable section.
- Expiration countdown.
- Warning that committed changes may not be reversible.

Actions:
- Reject.
- Confirm exact proposal.

Confirmation must be explicit. Enter must never trigger confirmation.

The proposal must be validated against the exact approved statement and applicable snapshot/hash.

On expiry or mismatch:
- Disable confirmation.
- Show the appropriate error.
- Require generating a new proposal.

Display the execution outcome:
- Committed.
- Rolled back.
- Affected rows.
- Duration.

Never bypass backend confirmation and authorization checks.

---

# 14. ETL Workflow

The ETL workflow uses a clear ordered plan.

Plan card:
- Plan summary.
- Input dataset.
- Ordered operations.
- Input columns.
- Expected output columns.
- Execution status.

Example steps:
1. Filter.
2. Group by.
3. Aggregate.
4. Sort.
5. Export.

Running state:
- Elapsed time.
- Rows processed where available.
- Progress where available.

Output:
- Row count.
- Column count.
- Warnings.
- Preview.
- Download.
- Open in new chat.

Memory-limit errors should explain the limit and suggest filtering or splitting the input.

---

# 15. Tasks

Route: `/tasks`

## 15.1 Task List

Display:
- Task ID.
- Task type.
- Source.
- Status.
- Created time.
- Duration.
- Actions.

Filters:
- All.
- Running.
- Awaiting confirmation.
- Succeeded.
- Failed.
- Cancelled.
- Expired.

## 15.2 Task Details

Display:
- Task summary.
- Current status.
- Progress when available.
- Start time.
- Completion time.
- Source.
- Associated chat.
- Error code and safe message.
- Correlation ID where available.

Actions:
- Open associated chat.
- Cancel if cancellable.
- Copy correlation ID.

Failures remain visible and provide a corrective action where appropriate.

---

# 16. Settings

Route: `/settings`

Use a settings navigation layout with a main content panel.

Sections:

## Profile
- Email.
- Account information.
- Profile details where supported.

## Security
- Change password.
- Password validation.
- Active session information where supported.

## AI Consent
- Provider information.
- Data categories.
- Processing purpose.
- Retention information.
- Consent status.
- Review or update consent where supported.

## Appearance
- Light.
- Dark.
- System.

## Account
- Account status.
- Available account management actions.
- Deactivation or deletion only where backend functionality exists.

Use clear save feedback and validation messages.

---

# 17. Admin Console

Route: `/admin`

Only authorized administrators can access this area.

## 17.1 Admin Dashboard

Display available platform metrics:
- Users.
- Active connections.
- Running tasks.
- Failed tasks.
- Platform health.

Use charts only when real data is available.

## 17.2 Administration Sections

Implement screens according to available backend capabilities:
- User management.
- Platform settings.
- External LLM/provider configuration.
- Audit event viewing.
- System health.

Sensitive settings must have appropriate authorization and explicit confirmation.

Never display provider API keys or user passwords.

---

# 18. Responsive Design

## 18.1 Breakpoints

| Breakpoint | Width | Behaviour |
|---|---:|---|
| Mobile | 360–767px | Drawer navigation and stacked content |
| Tablet | 768–1023px | Collapsed sidebar and responsive grids |
| Desktop | 1024–1439px | Full application shell |
| Large desktop | 1440px+ | Full shell and wider content |

## 18.2 Sidebar

Desktop:
- Fixed or sticky sidebar.
- Collapsible.

Tablet:
- Collapsed icon sidebar.

Mobile:
- Hidden by default.
- Opens through menu button.
- Overlay drawer.

## 18.3 Dashboard

- Desktop: three metric cards in one row.
- Tablet: two columns where appropriate.
- Mobile: single column.

## 18.4 Chat

- Full available conversation width.
- Responsive message containers.
- Composer fixed at the bottom of the chat area.
- Context panel becomes a drawer.
- Buttons remain touch-friendly.

## 18.5 Tables

- Bounded horizontal scrolling.
- Sticky first column where practical.
- No broken page-wide overflow.

## 18.6 Dialogs

- Centered dialog on desktop.
- Full-screen sheet or drawer on mobile.
- Important confirmation actions remain accessible.

Admin and schema views may display a responsive notice below 768px if their full functionality cannot be supported.

---

# 19. Accessibility

Target WCAG 2.1 AA.

Requirements:
- Sufficient text contrast.
- Visible focus rings.
- Keyboard-accessible navigation.
- Semantic HTML.
- Accessible form labels.
- Screen-reader-friendly errors.
- Logical tab order.
- Accessible dialog focus management.
- `aria-live="polite"` for task updates.
- `aria-live="assertive"` for critical errors.
- Status never conveyed through colour alone.
- Reduced-motion support.
- Meaningful alternative text for relevant images.

---

# 20. Loading, Empty and Error States

Every data-driven page must define these states.

## Loading
- Skeleton layouts matching final content.
- No unnecessary full-page spinners.
- Progress indicators for long operations.

## Empty
- Relevant icon.
- Short explanation.
- One primary action.

## Success
- Clear success message.
- Inline confirmation where possible.
- Toast for actions without an existing visible result.

## Error
- Safe, understandable message.
- Error code where available.
- Retry action where appropriate.
- Correlation ID where relevant.

## Offline
- Persistent offline banner.
- Clear connection status.
- Retry action.

## Cancelled / Expired
- Retain task or proposal information.
- Show clear status.
- Explain the next appropriate action.

Toasts:
- Approximately 6-second duration.
- Errors persist until dismissed.

---

# 21. Frontend Implementation Standards

## 21.1 Component Architecture

Use reusable, typed components.

Suggested organization:

- `components/ui/` — buttons, inputs, cards, dialogs, badges.
- `components/layout/` — sidebar, header, application shell.
- `components/dashboard/` — dashboard widgets.
- `components/chat/` — messages, composer, proposals, results.
- `components/connections/` — connection forms and schema explorer.
- `components/datasets/` — uploader, preview and profiles.
- `components/tasks/` — task cards, filters and details.
- `components/settings/` — settings sections.
- `components/admin/` — administration components.

Adapt to the existing repository rather than creating unnecessary duplicate structures.

## 21.2 Styling Rules

- Use centralized theme variables.
- Reuse shared spacing and typography tokens.
- Avoid arbitrary hardcoded styles.
- Avoid duplicate global CSS declarations.
- Keep responsive styles consistent.
- Do not create competing theme implementations.
- Do not use inline styling as a replacement for the design system.

## 21.3 API Integration

- Use the generated API client where available.
- Keep API types aligned with backend schemas.
- Use actual backend data.
- Implement loading, error and empty states.
- Never present fabricated API success.
- Never bypass authentication or authorization.

## 21.4 Navigation and Interaction

Every visible navigation item must lead to a valid route.

Every action button must:
- Perform its intended action.
- Show a loading state when necessary.
- Handle errors.
- Prevent duplicate submissions.
- Provide feedback.

Do not leave decorative buttons that appear functional but do nothing.

## 21.5 Performance

- Avoid unnecessary client-side rendering.
- Use pagination or virtualization for large tables.
- Avoid unnecessary animation.
- Optimize images and icons.
- Avoid unnecessary dependencies.
- Prevent repeated API requests.
- Preserve Next.js server/client rendering correctness.

---

# 22. Implementation Completion Criteria

The frontend is not considered complete merely because one dashboard page renders.

All of the following must be reviewed:

### Design
- [ ] Professional light theme.
- [ ] Professional dark theme.
- [ ] Theme persistence.
- [ ] Consistent typography.
- [ ] Consistent spacing and component sizing.
- [ ] Gradients and colours used consistently.
- [ ] Subtle motion and transitions.
- [ ] Responsive layouts.

### Application Pages
- [ ] Login.
- [ ] Registration.
- [ ] Email verification.
- [ ] Forgot password.
- [ ] Reset password.
- [ ] Consent.
- [ ] Dashboard.
- [ ] Chat history.
- [ ] Chat workspace.
- [ ] Connection list.
- [ ] Connection create/edit.
- [ ] Connection details.
- [ ] Schema explorer.
- [ ] Dataset list.
- [ ] Upload page.
- [ ] Dataset details.
- [ ] Task list.
- [ ] Task details.
- [ ] Settings.
- [ ] Admin dashboard and supported admin screens.

### Functionality
- [ ] Navigation works.
- [ ] Forms validate.
- [ ] Theme switching works.
- [ ] Available API operations are integrated.
- [ ] Chat workflows work where backend endpoints exist.
- [ ] Proposal review and confirmation respect backend security.
- [ ] Results and exports work where supported.
- [ ] Error and empty states work.
- [ ] No fake successful operations.

### Quality
- [ ] No broken routes.
- [ ] No hydration warnings.
- [ ] No TypeScript errors.
- [ ] Relevant lint checks pass.
- [ ] Production build passes.
- [ ] No unintended changes to unrelated files.

A feature that depends on a missing backend endpoint must be documented as a backend dependency, not marked complete.

---

# 23. Release Scope and Dependencies

The visual system, page layouts and navigation are required across the complete frontend.

Functional availability depends on actual backend APIs.

Important dependencies:
- Authentication and email verification endpoints.
- Connection management and schema discovery endpoints.
- Dataset upload and profiling endpoints.
- Chat and orchestration endpoints.
- Proposal validation and confirmation endpoints.
- Task tracking endpoints.
- Results and export endpoints.
- Admin and audit endpoints.

The frontend must not invent unsupported functionality.

If an endpoint is missing:
1. Implement the appropriate UI.
2. Display a clear unavailable state.
3. Document the missing endpoint.
4. Do not simulate successful execution.

The exact implementation must remain consistent with SRS, PRD, TRD and ARCHITECTURE.

---

# 24. Final Design Principle

IntelliData-AI must feel like one complete, coherent, professional AI SaaS product.

Every page must share the same design language. Every action must have a defined behaviour. Every state must be visible. Both themes must be polished. The chat experience, database connections and dataset workflows must receive the same level of attention as the dashboard.

**A single attractive dashboard does not constitute a complete frontend. The entire application must be visually consistent, navigable, responsive and functional.**