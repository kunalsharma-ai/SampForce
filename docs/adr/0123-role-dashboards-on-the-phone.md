# ADR 0123: Role dashboards on the phone

Status: accepted (2026-12-04)

## Context

Kunal asked for a phone dashboard that shows how much work he and his team are doing, with a different dashboard for
each workspace level: the Super Workspace sees the whole organisation, a manager their team, an executive themself.
Each needs figures compared with the period before, period filters (Today, Yesterday, 7 days, 30 days, This month,
Previous month, Custom), and level-specific parts: rankings, people with no activity and a manager comparison for the
Super Workspace; executive comparison, team targets and alerts for managers; today's productivity, target rings and a
"what to do next" queue for executives. The Super Workspace must decide what each level sees. Every figure must come
from stored records, each counted once, and email figures must be honest (an open is never a reply, ADR 0115).

## Decision

1. **One endpoint, scope from the hierarchy.** `GET /mobile/insights?period&from&to&tz` works out the scope on the
   server: `ORGANISATION` for a Super Workspace member who can manage people, `TEAM` for a manager (the workspaces of
   their branch), `SELF` otherwise. Nothing in the request can widen it.
2. **Periods compared fairly.** Each period has a previous one of the same length; "This month" is compared with the
   same number of days of last month. Custom periods need both dates and may span at most one year. Day boundaries
   follow the phone's time zone.
3. **Figures counted once.** Leads generated = companies created; leads assigned = distinct companies whose owner
   changed; leads contacted = distinct companies reached by an outreach activity or a tracked email; emails come from
   tracked emails (sent, delivered, opened by a person, replied), with possible privacy-proxy opens shown apart and
   never counted; deals won and lost use the close date; revenue reuses the revenue metric. "Follow-ups pending" is a
   current figure with no comparison.
4. **The Super Workspace configures it.** `MobileAppConfig.insights` holds, per level, the sections (in order), the
   key figures (in order), the opening period, charts on or off and the refresh interval. Sections that do not suit a
   level are dropped when saving. The dashboard shows only when the "Performance dashboard" home card is on that
   level's home screen; otherwise the endpoint answers 403 `MOBILE_MODULE_OFF`. The server works out only the sections
   switched on.
5. **The phone draws it.** The `role_dashboard` home card renders period chips, KPI cards with change chips, target
   rings with pace (achieved / on track / needs attention / behind, from progress against time elapsed), rankings,
   alerts, the queue, trends, the activity monitor and achievements. It refreshes on the configured interval only while
   the screen is focused and the app is in the foreground. Existing home cards stay.

## Consequences

- Older saved configurations get default insight settings and the card on the home screen (normalize).
- The figures are worked out on each request; large organisations may want caching later.
- Tests: `apps/api/test/mobile-insights.e2e.test.ts` (scope, honest email counts, custom period, config enforcement),
  `packages/types/src/mobile-insights.test.ts`, `apps/web/e2e/mobile-config.spec.ts` (Role dashboards step).
