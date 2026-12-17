# GatewayOps — Solutions

Fixes for the 10 production issues in [`problems.md`](./problems.md). Each section follows the submission template: root cause, impact, fix, verification, prevention.

## Summary

| # | Problem | Severity | Root cause (one line) | Status |
|---|---------|----------|-----------------------|--------|
| 1 | Inaccurate dashboard totals | 🔴 High | Summary cached 1 h under a key that ignored the date range; counts returned as strings | ✅ Verified |
| 2 | Incomplete log pagination | 🟡 Medium | `offset = page * limit` with 1-based pages; unstable sort; response used `logs` instead of `data` | ✅ Verified |
| 3 | Dashboard metrics don't refresh | 🔴 High | 1 h cache with no invalidation; data is written straight to Postgres, bypassing the API | ✅ Verified |
| 4 | Combined filters return wrong results | 🟡 Medium | Status filter used `orWhere`; UI's status *class* (`5`) compared as an exact code | ✅ Verified |
| 5 | Rate limit RPM is wrong | 🔴 High | Minutes rounded down before dividing (`Math.floor(seconds / 60)`), result rounded down too | ✅ Verified |
| 6 | Failed login count too low | 🔴 High | Only `login_failure` counted; failures are also recorded as `failed_login` | ✅ Verified |
| 7 | Logs endpoint slow at scale | 🔴 High | One query per row for the service name; no index for service + status filters | ✅ Verified (< 40 ms at 1M rows) |
| 8 | Non-admin access to admin endpoint | 🔴 Critical | `roleGuard` placed *after* the handler; `authMiddleware` never mounted at all | ✅ Verified |
| 9 | Cards and charts show different values | 🟡 Medium | Summary query key had no date range; cards and charts used different default ranges | ✅ Verified |
| 10 | Single-day date filter returns nothing | 🟡 Medium | Logs page had no date filter at all; API turned `from=to=YYYY-MM-DD` into midnight to the same midnight | ✅ Verified |

**Final verification run:** 149 automated checks across all 10 problems. They ran against the running Docker stack, on the 10k seeded rows plus a temporary 1M-row copy of the database for Problems 7 and 10. All pass; the browser-driven dashboard check (53 of them) passed 3 times in a row. See [How this was verified](#how-this-was-verified).

### Files changed

| Area | Files |
|------|-------|
| API: repositories | `metrics.repository.ts`, `logs.repository.ts`, `rateLimits.repository.ts`, `auth.repository.ts` |
| API: services / routes / controllers | `metrics.service.ts`, `logs.service.ts`, `metrics.routes.ts`, `logs.controller.ts`, `index.ts` |
| API: new | `services/metricsCacheInvalidator.ts`, `constants/authEvents.ts` |
| Web | `app/page.tsx`, `app/logs/page.tsx`, `app/auth-stats/page.tsx`, `app/rate-limits/page.tsx`, `hooks/useDashboardMetrics.ts`, `components/ui/DateRangePicker.tsx`, `components/logs/LogFilters.tsx` |
| Web: new | `lib/dateRange.ts` |
| Database | `migrations/006_add_api_logs_composite_index.ts`, `migrations/007_add_metrics_change_notify_triggers.ts`, `docker/postgres/init.sql` (and the unused copy `01-init-schema.sql`, kept in sync) |
| Dependencies | `apps/api/package.json`: `@types/pg` (dev) |

---

## Bug Fix: Problem 1 — Inaccurate Dashboard Totals

**Root Cause:**
The `COUNT(*)` query in `metrics.repository.ts` was correct; the inflation came from the cache in front of it (`metrics.service.ts`):
1. The summary was cached in Redis for **1 hour** under one fixed key, `metrics:summary`. The key ignored `from`/`to`, so whichever request filled it first decided what everyone saw. When rows were later removed (retention, reseeding), the dashboard kept showing the old, larger total while `SELECT COUNT(*)` already showed the new one. A 15–20% drop in the table appears as exactly that inflation.
2. Postgres returns `COUNT(*)` as `bigint`, which the `pg` driver turns into a **string** (`"10000"`). The `as any` cast hid this. Arithmetic happened to work through implicit conversion, but any `+` would join strings instead of adding (`"10000" + "250"` → `"10000250"`).

**Impact:** Totals shown to users did not match the database; capacity planning and SLA reporting relied on stale numbers.

**The Fix:**
```diff
// apps/api/src/repositories/metrics.repository.ts
-    const countResult = await query.clone().count('*').first() as any;
-    const totalRequests = countResult.count;
+    // pg returns COUNT(*) as bigint -> string; convert explicitly.
+    const countResult = await query.clone().count('* as count').first() as any;
+    const totalRequests = Number(countResult?.count ?? 0);
```
(Applied to all six summary fields.)
```diff
// apps/api/src/services/metrics.service.ts
-    const cacheKey = `metrics:summary`;
+    const cacheKey = `metrics:summary:v${version}:${from ?? 'all'}:${to ?? 'all'}`;
 ...
-    await redis.setEx(cacheKey, 3600, JSON.stringify(summary));
+    await redis.setEx(cacheKey, SUMMARY_CACHE_TTL_SECONDS /* 30 */, JSON.stringify(summary));
```
The key now includes the date range; Problem 3 adds `v${version}` and immediate invalidation. The dashboard opens with no date range, so the cards cover every record and match the SQL count (see Problem 9).

**Verification:**
- Dashboard rendered in a real browser: the **Total Requests** card shows `10000` and `SELECT COUNT(*) FROM api_logs` returns `10000`.
- Added 500 rows → card `10500` = SQL `10500`; removed them → `10000` = `10000`.
- API now returns numbers: `"total_requests": 10000`, not `"10000"`.

**Prevention:**
- Every cache key must include every parameter that changes the result; review cache keys like query filters.
- Convert database aggregates at the repository boundary (`Number(...)`) and avoid `as any`, which hides type mismatches.
- An end-to-end test comparing the dashboard total with `SELECT COUNT(*)` after inserting and deleting rows.

---

## Bug Fix: Problem 2 — Incomplete API Log Pagination

**Root Cause** (`apps/api/src/repositories/logs.repository.ts`):
1. **Off-by-one offset:** `offset = page * limit` with 1-based pages, so page 1 started at record 11. The first 10 records were never shown and the last page fell past the end.
2. **Unstable sort:** ordering only by `created_at` lets rows with the same timestamp come back in any order between queries, so records could repeat across pages or page 1 could change on a return visit.
3. **Wrong response key:** the API returned `{ logs, meta }`, but the shared `PaginatedResponse<T>` contract and the Logs page expect `{ data, meta }`, so the table received nothing.
4. `total` was a string, and `page`/`limit` weren't validated (`page=0`, `limit=abc`).

**Impact:** Users couldn't see complete logs; debugging from the Logs page was unreliable.

**The Fix:**
```diff
-    const offset = page * limit;
+    // Pages are 1-based: page 1 -> offset 0.
+    const offset = (page - 1) * limit;

     const logs = await query
-      .orderBy('created_at', 'desc')
+      .orderBy('api_logs.created_at', 'desc')
+      // Tiebreaker: rows sharing a timestamp must keep a stable order across pages.
+      .orderBy('api_logs.id', 'desc')

     return {
-      logs: logs as ApiLog[],
+      data: logs as ApiLog[],
       meta: {
-        total: total.count,
-        pages: Math.ceil(total.count / limit),
+        total,                                   // Number(...)
+        pages: Math.max(1, Math.ceil(total / limit)),
```
- `logs.service.ts`: `page` falls back to 1 and `limit` to 10 when invalid; `limit` is capped at 100.
- `app/logs/page.tsx`: changing a filter resets to page 1, since the old page number may not exist in the new results.

**Verification:**
- Page 1 = SQL `ORDER BY created_at DESC, id DESC LIMIT 10`; page 2 = `OFFSET 10`; no overlap.
- Returning to page 1 shows identical records.
- `meta.total` = 10000 = SQL; `pages` = 1000; page 1000 is reachable and has 10 rows; page 1001 is empty.
- Going through every page (100 per page) returns all 10,000 records exactly once.
- `page=0&limit=abc` → page 1, limit 10.
- In the browser: the Logs page shows 10 rows and "Page 1 of 1000 | Showing 10 of 10000 records".

**Prevention:**
- A test that goes through every page and checks for no duplicates or gaps.
- Always add a unique tiebreaker column to `ORDER BY` for paginated queries.
- Type API responses with the shared `PaginatedResponse<T>` so a wrong key fails to compile.

---

## Bug Fix: Problem 3 — Dashboard Metrics Don't Refresh

**Root Cause:**
1. The summary was cached for **1 hour** (`setEx(cacheKey, 3600, …)`), and nothing ever cleared it.
2. New data reaches Postgres directly (ingest jobs, `psql`), bypassing the API, so the API could not clear the cache when it wrote.
3. On the client, React Query's global `staleTime` of 5 minutes kept old data when moving between pages.

**Impact:** Stale metrics on a monitoring dashboard, so alerts and decisions were based on old data.

**The Fix:** clear the cache whenever the data changes, using Postgres `LISTEN/NOTIFY`.
1. **Database triggers** (migration `007_…`, also in `init.sql`) on `api_logs`, `auth_events` and `rate_limit_violations`, the tables the cards read. They fire on any `INSERT`/`UPDATE`/`DELETE`/`TRUNCATE`:
   ```sql
   CREATE FUNCTION notify_metrics_data_changed() RETURNS trigger AS $$
   BEGIN PERFORM pg_notify('metrics_data_changed', TG_TABLE_NAME); RETURN NULL; END;
   $$ LANGUAGE plpgsql;
   CREATE TRIGGER api_logs_metrics_changed
     AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON api_logs
     FOR EACH STATEMENT EXECUTE FUNCTION notify_metrics_data_changed();
   ```
   They fire once per statement, so a bulk insert sends one notification, and only when the change commits, so rolled-back writes send none.
2. **Listener** (`services/metricsCacheInvalidator.ts`): keeps its own Postgres connection open and `LISTEN`s on that channel. Each notification calls `invalidateMetricsCache()`. If the connection drops, it reconnects every 5 s and clears the cache once on reconnect, in case it missed changes.
3. **Versioned cache keys** (`metrics.service.ts`): clearing the cache means incrementing `metrics:version`, which is part of every key:
   ```diff
   +export async function invalidateMetricsCache(): Promise<void> {
   +  await redis.incr(CACHE_VERSION_KEY);
   +}
   ...
   -    const cacheKey = `metrics:summary`;
   +    const version = (await redis.get(CACHE_VERSION_KEY)) ?? '0';  // read BEFORE querying
   +    const cacheKey = `metrics:summary:v${version}:${from ?? 'all'}:${to ?? 'all'}`;
   ```
   Deleting keys instead would leave a race: a request that read old data just before a change could save it just after the cache was cleared. With versioned keys that old entry is simply never read. The 30 s expiry remains only as a backstop.
4. **Client** (`hooks/useDashboardMetrics.ts`): dashboard queries use `staleTime: 0` and refresh every 15 s.

**Verification** (the steps from `problems.md`, with no waiting between them):

| Check | Result |
|---|---|
| Dashboard shows 10000 → `INSERT` 250 rows via `psql` → reload | Card shows **10250** = SQL |
| Insert / delete / update, read on the very next request | All reflected immediately |
| New `auth_events` / `rate_limit_violations` rows | Auth Failures / Rate Limit Violations cards update immediately |
| Repeated reads with no change | Served from cache (version unchanged, cached entry exists) |
| `BEGIN; INSERT …; ROLLBACK;` | Cache **not** cleared |
| `docker compose restart postgres` under the API | Listener reconnected; next insert reflected immediately |
| Fresh database built from `init.sql` | Triggers created |

**Prevention:**
- For any cache, decide up front how it's cleared ("what clears this entry?"), not only how long it lives.
- When data can be written outside the application, clear caches from the database side (triggers, change data capture) rather than from application writes.
- Monitoring views should default to short cache times on both server and client.

---

## Bug Fix: Problem 4 — Combined Filters Return Wrong Results

**Root Cause** (`logs.repository.ts`):
1. `query.orWhere('status_code', statusCode)` turned `service AND status` into `service OR status`.
2. The UI sends a status **class** (`2`, `4`, `5` for 2xx/4xx/5xx), but the API compared it as an exact code (`status_code = 5`), which matches nothing.
3. An unknown service slug silently removed the service filter, returning every service.

Before the fix, Payment Service + 5xx returned **2000** rows with codes 202–547; the correct answer is **200**.

**Impact:** Users couldn't narrow problems down to one service; troubleshooting results were misleading.

**The Fix:**
```diff
-    if (service) {
-      const serviceRecord = await db('services').where('slug', service).first();
-      if (serviceRecord) {
-        query = query.where('service_id', serviceRecord.id);
-      }
-    }
-    if (statusCode) {
-      query = query.orWhere('status_code', statusCode);
-    }
+    // Every filter below is AND-ed: never use orWhere here.
+    let query = db('api_logs').join('services', 'api_logs.service_id', 'services.id');
+    if (service) {
+      // An unknown slug must match nothing, not silently drop the filter.
+      query = query.where('services.slug', service);
+    }
+    if (statusCode !== undefined) {
+      if (statusCode >= 1 && statusCode <= 5) {
+        // Status class as sent by the UI ("5" = 5xx).
+        query = query.whereBetween('api_logs.status_code', [statusCode * 100, statusCode * 100 + 99]);
+      } else {
+        query = query.where('api_logs.status_code', statusCode);
+      }
+    }
```
`logs.controller.ts`: a non-numeric `statusCode` (e.g. `abc`) is ignored instead of reaching SQL.

**Verification** (every check compared with a SQL count):
- Payment Service + 5xx → **200** rows, all from Payment Service and all 5xx; SQL = 200.
- user-service + 2xx (1500), order-service + 4xx (300), analytics-service + 5xx (200): all equal SQL.
- An exact code (`547`) still works; three filters at once (service + status + search) = SQL.
- An unknown service → 0 rows; `statusCode=abc` → 200 OK, filter ignored.
- The same checks on the 1M-row copy (e.g. Payment Service + 5xx = 20000 = SQL).

**Prevention:**
- Avoid `orWhere` in query builders unless it's wrapped in a grouped `where(builder => …)`.
- Tests for combined filters, not just each filter on its own.
- Define the query parameters (class vs exact code) in a validated schema shared by UI and API.

---

## Bug Fix: Problem 5 — Rate Limit Calculations Are Wrong

**Root Cause** (`rateLimits.repository.ts`):
```ts
const totalMinutes = Math.floor(windowSeconds / 60);          // 90 s -> 1 min
const rpm = Math.floor(totalRequests / totalMinutes);         // result rounded down too
```
1. **Minutes were rounded down before dividing**, so a 90 s window counted as 1 minute and 119 s as 1 minute. The error depended on how far the window was from a whole number of minutes, as reported.
2. **The result was rounded down to a whole number**, so 666.67 could never be shown.
3. **With no range**, it summed all-time requests but divided by a fixed 60 minutes (the API returned `668`).
4. The sum and count came back as strings.

> Note: the example in `problems.md` (~555 shown) doesn't come out of this code. Rounding the minutes down gives **1000** for 1000 requests in 90 s, which is too *high*. The required behaviour is the same either way: 666.67 for any window length.

**Impact:** Wrong throttling and capacity decisions; SLA breaches could go unnoticed.

**The Fix:**
```diff
+export function calculateRpm(totalRequests: number, windowSeconds: number): number {
+  if (!Number.isFinite(totalRequests) || !Number.isFinite(windowSeconds) || windowSeconds <= 0) {
+    return 0;
+  }
+  const rpm = totalRequests / (windowSeconds / 60);   // fractional minutes
+  return Math.round(rpm * 100) / 100;                 // 2 decimal places
+}
 ...
-    const totalMinutes = Math.floor(windowSeconds / 60);
-    const rpm = totalMinutes > 0 ? Math.floor(totalRequests / totalMinutes) : 0;
+    requests_per_minute: calculateRpm(totalRequests, windowSeconds),
```
With no range, the request sum and the divisor now both use the last hour. Sums and counts are converted with `Number(...)`.

**Verification** (1000 requests placed in an otherwise empty period):

| Window | Expected | Result |
|---|---|---|
| 90 s (problem example) | 666.67 | ✅ 666.67 |
| 60 s | 1000 | ✅ 1000 |
| 45 s | 1333.33 | ✅ 1333.33 |
| 119 s | 504.2 | ✅ 504.2 (was 1000) |
| 3600 s | 16.67 | ✅ 16.67 |
| 0 s | 0, no error | ✅ 0 |
| 30-day range (page default) | Same calculation in SQL | ✅ 0.93 |

The Rate Limits page in the browser shows Requests/Min **0.93**.

**Prevention:**
- Never round intermediate values in rate calculations; round once, for display.
- Unit tests for window lengths that aren't whole minutes (`calculateRpm` is exported for this).
- Make the numerator and the denominator cover the same time window.

---

## Bug Fix: Problem 6 — Failed Login Count Is Too Low

**Root Cause:** failed logins are stored under **two** event types: `login_failure` and the older `failed_login`. The knex seed (`04_auth_events.ts`) writes each about half the time, and the API's `AuthEvent` type allows both. `auth.repository.ts` counted only `login_failure`. **The same bug was on the main dashboard's "Auth Failures" card** (`metrics.repository.ts`).

**Impact:** Undercounted security events: brute-force patterns go unnoticed and compliance reports are wrong.

**The Fix:** one list of every failure type, used by both queries:
```ts
// apps/api/src/constants/authEvents.ts
export const LOGIN_FAILURE_EVENT_TYPES = ['login_failure', 'failed_login'] as const;
```
```diff
// auth.repository.ts and metrics.repository.ts
-    db('auth_events').where('event_type', 'login_failure')
+    db('auth_events').whereIn('event_type', LOGIN_FAILURE_EVENT_TYPES)
```
The auth counts are also returned as numbers.

**Verification:** the Docker seed only writes `login_failure`, so 107 `failed_login` events were added (30% of failures, matching the report) and removed afterwards.

| | SQL from `problems.md` | Auth page "Failed Logins" | Dashboard "Auth Failures" |
|---|---|---|---|
| Before the fix | 357 | 250 ❌ | 250 ❌ |
| After the fix | 357 | **357** ✅ | **357** ✅ |
| After removing the test rows | 250 | 250 ✅ | 250 ✅ |

**Prevention:**
- Keep event-type lists in one shared constant, never as literals inside queries.
- Standardise the data: change `failed_login` rows to `login_failure` and make the seed write one form (left as a follow-up because it rewrites stored data).
- A check constraint or enum on `event_type` so new spellings can't appear unnoticed.

---

## Bug Fix: Problem 7 — API Logs Endpoint Is Slow at Scale

**Root Cause:**
1. **One query per row:** after fetching a page of logs, the code ran a separate `SELECT … FROM services` for every row, adding up to 100 database round trips per request.
   ```ts
   for (const log of logs) {
     const service = await db('services').where('id', log.service_id).first();
   }
   ```
2. **No index for the combined filter:** service + status filters used only the `status_code` index, reading **100,000** rows to keep 20,000.

**Impact:** Response times grew with page size and with the network delay to the database, which loads the database and slows the UI.

**The Fix:**
- Replace the per-row lookup with **one join** (shared with Problem 4):
  ```diff
  -    let query = db('api_logs');
  +    let query = db('api_logs').join('services', 'api_logs.service_id', 'services.id');
   ...
  +      .select('api_logs.*', 'services.name as service_name')
   ...
  -    for (const log of logs) {
  -      const service = await db('services').where('id', log.service_id).first();
  -      (log as any).service_name = service?.name;
  -    }
  ```
- **Composite index** (migration `006_…`, also in `init.sql`, applied to the live database):
  ```sql
  CREATE INDEX idx_api_logs_service_status_created
    ON api_logs (service_id, status_code, created_at);
  ```
  The query plan now uses this index alone, reading only the 20,000 matching rows; the count no longer reads the table at all.

**Verification:** a temporary copy of the database with **1,000,000** rows over 30 days; median of 5 requests each:

| Request | Before | After | Target |
|---|---|---|---|
| `/logs` | 25 ms | 31 ms | < 500 ms ✅ |
| `/logs?service=payment-service&statusCode=5` | 36 ms | **7 ms** | ✅ |
| `/logs?service=payment-service&statusCode=500` | 49 ms | **5 ms** | ✅ |
| `/logs?limit=100` | 59 ms | **35 ms** | ✅ |
| `/logs?page=500` | 25 ms | 37 ms | ✅ |
| `/logs?search=payments` | 38 ms | 39 ms | ✅ |
| `/logs?from=…&to=…` (single day) | 4 ms | 10 ms | ✅ |

Single runs vary by about ±10 ms. Some "before" numbers are low only because the old query was wrong and returned almost nothing (e.g. single day → 0 rows).

> The reported 8–15 s couldn't be reproduced in this setup: Postgres runs in Docker next to the API, so each extra query costs well under 1 ms. The cost of the per-row queries grows with the delay to the database: at 5 ms per round trip, a 100-row page adds about 500 ms. Removing them makes the endpoint's speed independent of that delay.

**Prevention:**
- Look for queries inside loops in code review (`await db(...)` inside `for`).
- Run `EXPLAIN ANALYZE` on new filter combinations against a production-sized dataset.
- A performance test against a seeded large dataset in CI, with a latency limit.

---

## Bug Fix: Problem 8 — Non-Admin Users Can Access Admin Endpoint

**Root Cause** (`routes/metrics.routes.ts`), two bugs together:
1. **The guard came after the handler:**
   ```ts
   router.get('/admin/detailed', handler, roleGuard('admin'));
   ```
   Express runs a route's functions in the order listed. The handler sent the response first, so `roleGuard` never ran.
2. **`authMiddleware` was never mounted anywhere**, so `req.user` was never set. That made it worse than reported: a request with **no token at all** received the admin data (HTTP 200). Simply reordering would also have locked out real admins.

**Impact:** Critical: anyone, not only authenticated users, could read admin-only data.

**The Fix:**
```diff
+import { authMiddleware } from '../middleware/auth.middleware';
 ...
+// Everything under /admin requires a valid token AND the admin role.
+// Mounted before any route so it always runs first.
+router.use('/admin', authMiddleware, roleGuard('admin'));
 ...
-router.get('/admin/detailed', (req, res, next) => controller.getDetailedMetrics(req, res, next), roleGuard('admin'));
+router.get('/admin/detailed', (req, res, next) => controller.getDetailedMetrics(req, res, next));
```
Guarding the whole `/admin` path, before any route, also protects admin routes added later, and the guard can't be placed after a handler again.

**Verification** (with real tokens signed using the API's `JWT_SECRET`):

| Request | Status |
|---|---|
| No token (the `curl` from `problems.md`) | **401** (was 200) |
| Viewer token | **403** `{"error":"Insufficient permissions"}` |
| The web app's demo token | 401 |
| Admin role but wrong secret, expired, or `alg=none` | 401 |
| Viewer: different case `/Admin/Detailed`, trailing slash | 403 |
| Admin token | **200** with data |
| The four public dashboard endpoints | 200 (unchanged) |

**Prevention:**
- Apply authentication and authorisation at the router level for whole path prefixes, not per route.
- Automated authorisation tests: every admin route must return 401 without a token and 403 for a non-admin.
- See the follow-up below: the rest of the API has no authentication.

---

## Bug Fix: Problem 9 — Dashboard Cards and Charts Show Different Values

**Root Cause:**
1. **`hooks/useDashboardMetrics.ts`:** `queryKey: ['metrics', 'summary']` had no `from`/`to`. After the first range, every range reused the same cached answer, so the cards kept the first range's values.
2. **Different defaults:** the charts started at the last 24 hours while the cards were all-time, so they disagreed even before the picker was touched.
3. **`DateRangePicker`:** `<input type="datetime-local">` only accepts `YYYY-MM-DDTHH:mm`, so the ISO dates passed in showed as **blank** boxes. What it sent back was local time with no timezone, which the API read as UTC (off by 5h30 in IST).
4. **A range with only one end was ignored** by the metrics API (it filtered only when both `from` and `to` were set).
5. **Cards refreshed every 15 s, the charts never**, so new data made them disagree.

**Impact:** The same dashboard showed contradictory numbers, which undermines trust in it.

**The Fix:**
```diff
// hooks/useDashboardMetrics.ts
-    queryKey: ['metrics', 'summary'],
+    // The range MUST be part of the key.
+    queryKey: ['metrics', 'summary', from ?? null, to ?? null],
     queryFn: () => fetchMetricsSummary(from, to),
+    ...dashboardQueryOptions,   // { staleTime: 0, refetchInterval: 15_000 }, shared by every dashboard query
```
- `app/page.tsx`: the cards use the fixed hook. All four queries key on the **same** `{ from, to }` and share `dashboardQueryOptions`. **The dashboard opens with no date range (all data)**, which keeps Problem 1 working (Total Requests = `SELECT COUNT(*)`). Picking dates switches every component to them together.
- `DateRangePicker.tsx`: converts the ISO date to local `YYYY-MM-DDTHH:mm` for display and sends `new Date(local).toISOString()` (exact UTC). Clearing a field removes that end of the range.
- `metrics.repository.ts`: one helper, `applyRange()`, defines the range for every card and chart query, and either end can be used alone:
  ```ts
  function applyRange<T extends Knex.QueryBuilder>(query: T, column: string, from?: string, to?: string): T {
    if (from) query.where(column, '>=', from);
    if (to) query.where(column, '<=', to);
    return query;
  }
  ```
- `auth-stats` and `rate-limits` pages use the same picker. Their date boxes now display the dates instead of being blank; clearing a box keeps its previous value, because those endpoints need both ends.

**Verification:** the real dashboard driven in headless Edge: dates typed into the picker as a user would, cards read from the page, and the chart data captured from the page's own requests.

| Step | Cards (Total / Failed) | Chart totals match cards | All 4 requests used the same range |
|---|---|---|---|
| 1. Initial load (all data) | 10000 / 2500 = SQL | ✅ | ✅ |
| 2. Range A (1 h) | 3600 / 900 = SQL | ✅ | ✅ |
| 3. Range B (15 min) | 900 / 225 = SQL | ✅ | ✅ |
| 4. Back to range A (the reported case) | **3600** again, not B's 900 | ✅ | ✅ |
| 5. Only "from" set | 8256 / 2075 = SQL | ✅ | ✅ |
| 6. Both cleared | 10000 / 2500 | ✅ | ✅ |

The picker displayed `09:38` local time (IST) and the request carried `04:08Z`, so the timezone conversion is correct. 53/53 checks passed in each of 3 consecutive runs.

**Prevention:**
- Lint rule `@tanstack/eslint-plugin-query` → `exhaustive-deps`, which flags query keys that miss variables used in `queryFn`.
- Drive every component of a page from one shared state object and one shared query-options object.
- Keep input-format conversion (local time ↔ UTC) inside the input component.

---

## Bug Fix: Problem 10 — Single-Day Date Filter Returns No Results

**Root Cause:** two parts.
1. **The Logs page had no date filter.** The steps in `problems.md` ("go to /logs, click the date filter, pick June 1 for both dates") couldn't be followed: the filter bar had only Service, Status Code and Search. The only date pickers in the app were on the Dashboard, Auth Stats and Rate Limits pages. The bug itself is in the **Logs API**: the example `curl`, the SQL and the file to investigate (`logs.repository.ts`) all point there. The Dashboard was never affected, because its picker always sends a date *and* a time.
2. **The Logs API** (`logs.repository.ts`): `whereBetween('created_at', [from, to])` with `from = to = '2024-06-01'` becomes `created_at BETWEEN '2024-06-01 00:00' AND '2024-06-01 00:00'`, a zero-length range. Also, a range with only `from` or only `to` was ignored, and an invalid date caused a database error (HTTP 500).

**Impact:** Users couldn't view a single day's logs, either from the UI (no filter) or from the API (empty result); daily analysis and incident review were blocked.

**The Fix, part 1: a date filter on the Logs page**
- `DateRangePicker` gets a `mode="date"` option (`<input type="date">`) for picking whole days. `min`/`max` stop an end day before the start day. The dashboard keeps its date-and-time mode.
- `LogFilters` gets a **Date range** filter. A picked day becomes that **day in the user's own timezone**, because the logs table shows times in local time, so "17 Dec" must mean the user's 17 Dec. The helpers in `lib/dateRange.ts` compute the bounds with the browser's own `Date` (its timezone rules, DST and historical offsets included) and send them in UTC:
  ```ts
  // browser in IST (UTC+05:30)
  startOfLocalDay('2026-12-17') // "2026-12-16T18:30:00.000Z"    = 17 Dec 00:00:00 IST
  endOfLocalDay('2026-12-17')   // "2026-12-17T18:29:59.999999Z" = 17 Dec 23:59:59.999999 IST
  ```
  The end bound has microseconds because Postgres stores timestamps to the microsecond. One microsecond before the next local midnight is the last instant of the day, so the API's inclusive `<=` covers the whole day without reaching into the next.
- **Only complete dates are applied.** While a year is typed, `<input type="date">` reports partial years (`0002`, `0020`, `0202`). Those are not sent; the last results stay on screen, with a hint: "Enter a complete date with a 4-digit year".
- **Errors are shown, not hidden.** The Logs page used to spin through three retries on any failure and then show an empty page. A 4xx is now shown at once with the server's message; network errors and 5xx still retry.
- Changing the dates resets the list to page 1 (from Problem 2).

> **A bug found while testing by typing.** The first version built the offset string by hand (`+05:30`). Typing a year makes the input briefly report years like `0002`, when India's offset was the historical +5:53:28. That isn't a whole number of minutes, so the string came out invalid (`+05:53.4666…`) and the API refused it. With a short year (`17-12-26`) every request failed, and because the page hid errors it ended up blank, with records in the database for that day but nothing shown. Computing the bounds with `Date` and sending UTC, applying only complete dates, and showing errors fixed all three parts.

**The Fix, part 2: the Logs API**
```diff
-    if (from && to) {
-      query = query.whereBetween('created_at', [from, to]);
-    }
+    if (from) {
+      query = query.where('api_logs.created_at', '>=', from);
+    }
+    if (to) {
+      if (DATE_ONLY.test(to)) {   // /^\d{4}-\d{2}-\d{2}$/
+        // A bare date means the whole day: everything before the next midnight.
+        query = query.whereRaw(`api_logs.created_at < (?::date + interval '1 day')`, [to]);
+      } else {
+        query = query.where('api_logs.created_at', '<=', to);
+      }
+    }
```
A bare date as `to` (the form in the problem's `curl`) now means the whole day. Ending before the next midnight (rather than at `23:59:59`) includes the last fractional second of the day, and the day boundary is calculated by Postgres, so it matches `DATE(created_at)` exactly. Full timestamps, which the UI sends, keep their exact, inclusive bounds.

`logs.controller.ts` now refuses invalid dates with **400** `Invalid "from" date: …` instead of failing in the database with a 500. Checking with `Date.parse` alone isn't enough, because it accepts `2024-02-30`, which Postgres rejects; the date part must also be a real calendar date.

**Verification:**

*Logs page, driven in headless Edge* (dates picked as a user would; browser timezone Asia/Kolkata). Four test rows were placed at the edges of local days, to the microsecond, and removed afterwards:

| Test row | UTC | IST | Should belong to |
|---|---|---|---|
| A | 16 Dec 18:29:59.999999 | 16 Dec 23:59:59.999999 | 16 Dec |
| B | 16 Dec 18:30:00 | 17 Dec 00:00:00 | 17 Dec |
| C | 17 Dec 18:29:59.999999 | 17 Dec 23:59:59.999999 | 17 Dec |
| D | 17 Dec 18:30:00 | 18 Dec 00:00:00 | 18 Dec |

| Check | Result |
|---|---|
| Logs page has a "Date range" filter | ✅ two date inputs |
| **Problem 10 steps: same start and end day (17 Dec)** | Request `from=2026-12-16T18:30:00.000Z&to=2026-12-17T18:29:59.999999Z`; total **10002** = SQL for that local day (was: no filter at all) |
| Date typed on the keyboard, 17-12-2026 | Only valid requests sent; 17 Dec's records shown |
| Short year typed, 17-12-26 | No request sent; last results kept; hint shown (was: blank page) |
| API answers 400 / network down | Server's message shown at once / retried 3×, then a message (was: spinner, then blank) |
| Edge rows for 17 Dec | **B, C** included; A and D excluded ✅ |
| Same day, 16 Dec | Only **A** ✅ |
| A day with no logs (1 Jun 2024) | 0 records, page still works ✅ |
| 16–18 Dec range | Total = SQL, all of A, B, C, D ✅ |
| "To" day before "from" day | Blocked by the input's `min` ✅ |
| 17 Dec + Payment Service + 5xx | 200 = SQL ✅ |
| Clearing both dates | Filter removed, back to full total ✅ |

*API:*
- **1M-row copy, 30 days:** for every one of the 30 days, `?from=D&to=D` equals `SELECT COUNT(*) … WHERE DATE(created_at) = D` (e.g. 34560 = 34560).
- The problem's `curl` form `from=to=2026-12-17` → 10000 = SQL (was 0).
- Multi-day range (3 days → 103680 = SQL), `from` only, timestamp range (1440 = SQL), day + service + 5xx (692 = SQL).
- `abc`, `2024-13-45`, `2024-02-30`, `2023-02-29` → **400** with a message; `2024-02-29` (leap year) → 200.

**Prevention:**
- Use ranges that include the start and exclude the end (`>= start AND < end`) for date filters.
- Decide which timezone a "day" means (here: the user's, matching how timestamps are displayed) and convert at one place in the UI.
- Tests at the edges: same-day range, the last microsecond before midnight, the end of a month, leap days.
- Validate query parameters at the API boundary so bad input gets a 400, not a database error.
- Let `Date` compute timezone offsets; never format `+HH:MM` by hand. Test date inputs by typing, not only by setting a value.
- Every data view should show a visible error state; an empty table must mean "no records", never "the request failed".
- Check that a problem's reproduction steps can actually be followed in the UI.

---

## How this was verified

All checks ran against the running Docker Compose stack (API, web, Postgres, Redis) after rebuilding the images:

- **Database comparison:** every API and UI number above was compared with a direct `psql` query on the same data.
- **Real browser:** the dashboard, Logs, Auth Stats and Rate Limits pages were rendered in headless Microsoft Edge. Problem 9 was driven through the browser's debugging protocol (typing dates, reading the cards, capturing the page's requests).
- **Scale:** Problems 7 and 10 also ran against a temporary database with **1,000,000** rows over 30 days, served by a second API container. Both were removed afterwards.
- **Repeat runs:** after each fix, the earlier problems' checks were run again.
- **No data left behind:** test rows were tagged (`user_agent = 'claude-verify'` or an empty year such as 2030) and deleted; the live database is back to 10,000 logs, 1,000 auth events and 200 violations.
- **Final run:** **149** checks. 147 passed on the first run; the other 2 failed because of a timing issue in the *test script*: typing "from" before "to" briefly creates a "from only" range, and the script compared against that intermediate response. The page itself was correct; its cards matched SQL. After the script was fixed to compare against the response for the range under test, the browser dashboard check passed **53/53** in each of three consecutive runs, so all 149 pass.
- **Problem 10, Logs page date filter** (added afterwards): 16 browser and API checks, including the microsecond day-edge rows, all passed on the final build. The Logs, pagination, filter and dashboard checks were run again with it: 92/92 passed.

### Reproduce quickly

```bash
# P1  dashboard total vs SQL
docker compose exec postgres psql -U gatewayops -d gatewayops -c "SELECT COUNT(*) FROM api_logs;"
curl -s -H "Authorization: Bearer fake_token_for_demo" localhost:4000/api/v1/metrics/summary

# P2  page 1 must start at the newest record; last page reachable
curl -s -H "Authorization: Bearer fake_token_for_demo" "localhost:4000/api/v1/logs?page=1&limit=10"
curl -s -H "Authorization: Bearer fake_token_for_demo" "localhost:4000/api/v1/logs?page=1000&limit=10"

# P3  insert, then re-read immediately: total changes at once
docker compose exec postgres psql -U gatewayops -d gatewayops -c \
  "INSERT INTO api_logs (service_id, endpoint, method, status_code, latency_ms) VALUES ('650e8400-e29b-41d4-a716-446655440001','/x','GET',200,1);"
curl -s -H "Authorization: Bearer fake_token_for_demo" localhost:4000/api/v1/metrics/summary

# P4  only Payment Service, only 5xx (expect total 200)
curl -s -H "Authorization: Bearer fake_token_for_demo" "localhost:4000/api/v1/logs?service=payment-service&statusCode=5"

# P8  expect 401 without a token
curl -s -o /dev/null -w "%{http_code}\n" localhost:4000/api/v1/metrics/admin/detailed

# P10 a single day returns that day's records
curl -s -H "Authorization: Bearer fake_token_for_demo" "localhost:4000/api/v1/logs?from=$(date -u +%F)&to=$(date -u +%F)"
```

---

## Notes and follow-ups

These were found during the work but are outside the 10 problems, or need a decision first:

1. **The rest of the API has no authentication (security).** `authMiddleware` was never mounted, the web app sends a placeholder token (`fake_token_for_demo`), and there is no login endpoint that issues real tokens. Logs, services, auth stats and rate limits are readable by anyone who can reach the API. Problem 8 secures `/admin` only; full authentication needs a login flow first, or the web app stops working.
2. **Under constant ingest, the metrics cache does little.** With writes every second, almost every dashboard load runs the summary queries. That's the cost of always showing current data; grouping notifications (e.g. one clear per few seconds) would bring caching back if it becomes a problem.
3. **The migrations haven't been run.** The Docker setup builds from `init.sql` with `RUN_MIGRATIONS=false`. The SQL for migrations `006` and `007` was applied by hand and checked on a fresh `init.sql` build; neither migration has gone through `knex migrate:latest`.
4. **Two dates in the rate-limit summary.** Violations are counted by `created_at` and requests by `window_start`. In the seed data these are far apart, so a short range can show requests with zero violations.
5. **`peak_rpm` is hard-coded to `0`** in both the rate-limit summary and the detailed metrics.
6. **Mixed `failed_login` / `login_failure` data:** worth standardising (Problem 6, Prevention).
7. **Text search** (`LIKE '%…%'`) can't use an index; a trigram index would help if it becomes slow.
8. **Two meanings of "a day" in the Logs API.** The Logs page sends the user's local day as exact bounds. A bare `YYYY-MM-DD` sent straight to the API (as in the problem's `curl`) means the database's day, which is UTC in this setup. Both are deliberate and documented in the code, but API clients in other timezones should send explicit bounds.
