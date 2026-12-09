# ADR 0143: Billing page, requests to Sampledge and verified payments

Status: accepted (2026-12-09)

## Context

Kunal asked for the Super Workspace's Billing page to show everything the Console gave the client (plan, dates,
value, cycle, workspace allowances, every feature with its status, limits, use, resets and what happens at a limit),
a usage dashboard with filters and trends, the Console's own policies (never invented ones), a way to ask Sampledge
for upgrades, higher limits, workspaces and features, a tracked request workflow, and payments that only count once
Sampledge has verified them. No payment gateway yet; the design must take one later.

## Decision

- **Read, never typed:** `GET /billing/dashboard` builds the page from the subscription, plan terms, plan definitions,
  feature overrides, workspace nodes, the limits engine (ADR 0140, `UsageService.status`) and open invoices. Plan
  limits (seats, pipelines, AI credits, automation runs) and engine meters are shown together; an engine meter with the
  same key as a plan limit shows both periods.
- **Usage history:** `GET /billing/usage-history?from&to` (at most a year) gives daily totals: engine meters from the
  limits engine's day counters (organisation time zone), AI credits and automation runs from their own records.
- **Requests:** `BillingRequest` (BR-000123), `BillingRequestEvent` (status, message, quotation, payment, internal
  note) and statuses Submitted, Under review, Quotation shared, Awaiting customer approval, Payment pending, Payment
  received, Approved, Completed, Rejected (plus Withdrawn by the client). At most 10 open per client.
- **Quotations** carry lines, discount, tax (basis points), validity, payment terms and the exact changes applying will
  make (plan, cycle, period, seats, workspace caps, features, engine limits). Revising one bumps its version. Accepting
  a non-zero quotation issues an invoice (provider `QUOTATION`, numbered like offline invoices, so it never clashes
  with the one-open-offline-invoice rule) with a due date.
- **Payments** (`BillingPayment`): Not initiated, Requested, Pending, Under verification, Successful, Failed, Refunded.
  A client's "I have paid" is only ever Under verification. The billing team verifies (or marks failed) by hand, or
  records money that arrived unannounced. Verified money settles the invoice; a covered invoice is Paid and the
  request Payment received. `gateway` is `MANUAL` today; a gateway writes the same rows later.
- **Approve then apply:** approve needs Payment received; apply needs `billing.manage` + `subscriptions.manage`,
  changes the subscription through `recordSubscriptionChange`, sets limits through
  `ConsoleUsageService.setClientUsageLimits` (audited by the engine) before the request completes, and notifies the
  client. Every Console action writes the platform audit log.
- **Policies and payment methods** are platform settings the Console writes (11 sections, agreement link, methods with
  details). Clients see only written sections. Without methods, the old offline payment instructions show as a bank
  transfer method.
- **Console:** `/operator/billing` (queue with counts, request detail, quotation builder, payment verification,
  policies and payment methods). Notifications `billing.request` and `billing.payment_submitted`.

## Consequences

- The Billing page's old Usage, Features and Invoices blocks are replaced; the self-serve parts (status banner, open
  offline invoice, current plan, plans and checkout) stay under "Manage your subscription yourself".
- Limits on seats, pipelines and AI credits can be asked for but change only with the plan or seats; a quotation's
  limit lines can set only engine meters.
- Warnings at 75/90/100% show on the page; no notifications are sent for them yet.
