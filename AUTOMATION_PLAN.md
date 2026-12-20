# Backero automation plan

## Goal

Make every important business event move through one reliable chain:

`source data -> owner -> required action -> escalation -> management summary`

The system must state when a source is unavailable; it must never silently turn a failed or stale capture into a zero.

## Priority 1 — Automation control centre

Create a single internal status view for Admins with one row per automation:

| Automation | Health signal | Owner when unhealthy |
| --- | --- | --- |
| Marketplace collectors | last real capture per platform and capture state | Marketplace Manager + Admin |
| Google Sheets export | last successful export and last error | Admin |
| Gmail lead inbox | OAuth connection, last poll, processed/created/updated/error counts | CRO + Admin |
| WhatsApp notifications | connection/QR state and last successful send | Admin |
| CRO WhatsApp backup | sync state and latest imported message | CRO Manager |
| Task SLA | last run, missed updates, overdue task count | Department Manager |

Implementation:

1. Add a read-only `GET /api/automation/health` aggregation endpoint.
2. Persist successful and failed run metadata for jobs that do not already retain it.
3. Add a small Admin-only Automation Health page with clear `Healthy`, `Needs login`, `Delayed`, and `Failed` states.
4. Send one alert only when a health state changes; do not re-alert unchanged failures repeatedly.

Critical files: `backero-backend/src/services/automation.service.js`, `backero-backend/src/jobs/syncMarketplaceSheet.job.js`, `backero-backend/src/services/{emailLeadSync,marketplaceHealth,googleSheets}.service.js`, new automation controller/route, and an Admin frontend page.

## Priority 2 — Lead response SLA

1. Treat WhatsApp, Gmail, call summaries, and manual leads as one customer identity, using normalised phone first and email second.
2. A new lead must be assigned to a CRO and notify CRO, Production Manager, and Admin once.
3. Customer inbound activity is stored separately from actual team contact. Only team contact clears first-contact and overdue follow-up alerts.
4. Escalate uncontacted leads at 2 hours (CRO), 4 hours (manager), and next working day (Admin), respecting working hours.
5. Put the exact customer question into Q&A and give the lead a visible timeline.

Existing foundation: `emailLeadSync.service.js`, `leadContact.service.js`, `whatsappCroSync.service.js`, CRM lead controllers.

## Priority 3 — Task execution SLA

1. Assignment: one detailed WhatsApp message plus one in-app notification, never duplicates.
2. In progress: two-hour update checkpoint; employee and manager notified.
3. Overdue: employee, assigning manager, department, and Admin receive the relevant action. Manager must provide recovery ETA and plan.
4. The task health view should show unacknowledged, stale, blocked, overdue, and awaiting-review work.
5. Daily digest must list only actionable task totals and top blockers, not a stream of duplicate alerts.

Existing foundation: `task.controller.js`, `automation.service.js`, `Task` model.

## Priority 4 — Truthful marketplace and Sheets reporting

1. Save one platform/day snapshot only from real captured data, with capture time and source state.
2. Export separate platform tabs plus a summary tab to Google Sheets.
3. Daily leadership report displays order, sales, impressions, clicks, CTR, and CVR only when the source actually supplied them; otherwise it says `unavailable` or `no verified capture today`.
4. Do not use sample, cumulative, seven-day, or sales values as today’s orders.
5. Missing daily captures create an actionable health alert for Marketplace Manager and Admin.

Existing foundation: `MarketplaceSellerSnapshot`, `sellerHistory.service.js`, `marketplaceSheet.service.js`, `marketplaceHealth.service.js`, marketplace collectors.

## Priority 5 — Leadership digest

Send only two concise messages per day:

1. Morning action digest: new leads needing first contact, critical follow-ups, overdue/blocked tasks, low stock, and failed integrations.
2. Evening result digest: completed work, lead movement, production/stock exceptions, and verified marketplace figures.

Each section must be line-separated, capped in length, and link to the relevant Backero screen. Failed data is labelled rather than shown as zero.

## Rollout order

1. Build the Automation Control Centre first. It makes every subsequent automation observable and prevents silent failure.
2. Apply lead response SLA improvements.
3. Complete task SLA visibility and escalation verification.
4. Continue marketplace collector hardening, starting with Amazon credentials/session health.
5. Enable WhatsApp delivery only after the notification QR is scanned; test with one controlled recipient before broad alerts.

## Verification

1. Run backend syntax checks and frontend production build.
2. Create controlled test leads/tasks and verify exactly one notification per recipient/event.
3. Simulate Gmail sync, a missing marketplace capture, Sheets export failure, and an expired WhatsApp session; confirm the health page and one transition alert.
4. Verify live API and frontend health after deployment.
5. Cross-check daily digest values against source seller snapshots and Sheets rows before enabling production-wide delivery.
