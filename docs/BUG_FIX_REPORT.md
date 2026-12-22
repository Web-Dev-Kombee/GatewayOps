# GatewayOps Bug Fix Report

## P2 — Incomplete API log pagination

**Severity:** Medium
**Affected endpoint:** `GET /api/v1/logs`

### Root Cause

- The offset was `page * limit`, so page 1 skipped the 10 newest logs and the
  last page was always empty.
- Logs were sorted only by `created_at`, so logs with the same time had no fixed order.
- The API returned rows as `logs`, but the logs page reads `data`.

### Impact

Users could not see the newest logs, reach the last page, or see any rows in the table.

### The Fix

```diff
-    const offset = page * limit;
+    const offset = (page - 1) * limit;

       .orderBy('created_at', 'desc')
+      .orderBy('id', 'desc')

-      logs: logs as ApiLog[],
+      data: logs as ApiLog[],
```

- `total` is now returned as a number.
- Changing a filter returns the user to page 1.
- "Next" is disabled when there are no results.

**API change:** clients reading `logs` from this endpoint must now read `data`.

### Verification

Checked against the running API and 10,000 seeded logs:

- [x] Pages 1, 2 and 1000 match the same rows in SQL.
- [x] The last page returns 10 rows; before the fix it returned 0.
- [x] Reading every page returns all 10,000 logs exactly once.
- [x] A page past the end returns no rows.
- [x] In Chrome, Next and Previous work, choosing a filter returns to page 1, and
  "Next" is disabled when there are no results.
- [x] The API and web builds pass.

### Prevention

- Check the first and last pages of every paginated endpoint.
- Always sort by a unique column as well as the date.
