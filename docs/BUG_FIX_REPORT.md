# GatewayOps Bug Fix Report

## P3 — Dashboard metrics stayed stale

**Severity:** High  
**Affected endpoint:** `GET /api/v1/metrics/summary`

### Observed behavior and root cause

The API returned 10,000 requests for June 1–2, 2024 (UTC), while PostgreSQL
counted zero rows over the same interval. Redis held the all-time summary
under `metrics:summary`. Every date range read that key, and a cache hit
returned before the database query ran. The one-hour expiry also allowed
direct database writes to remain invisible to subsequent summary requests.

### Change and trade-off

[MetricsService](../apps/api/src/services/metrics.service.ts) now uses separate
keys for the all-time summary and each requested date range. A new key prefix
keeps entries written under the previous scheme out of new responses.

The service caches each summary for 30 seconds. Logs can enter PostgreSQL
directly, so invalidating only on API writes would miss those inserts.
The shorter expiry trades more frequent database reads for fresher responses.
The first request after expiry recomputes the summary.

### Verification and regression coverage

- **Manual API check:** Consecutive all-time, June, and all-time requests
  returned **10,000 → 0 → 10,000**. Both totals matched their SQL counts.
- **Automated integration test:** The [P3 test](../apps/api/tests/p3-metrics-cache.test.cjs)
  used disposable PostgreSQL and Redis containers. It checked range isolation,
  inserted a log directly into PostgreSQL, and confirmed that the warm cache
  still served the previous count. The same query returned one additional
  request after a 31-second wait.
- **Recorded result:** API build succeeded; one integration test passed,
  zero failed (33.3 seconds). This check covers the backend service. Dashboard
  date selection is tracked separately under P9.

To rerun from the repository root with Docker running:

```bash
npm --prefix apps/api run build && node --test apps/api/tests/p3-metrics-cache.test.cjs
```
