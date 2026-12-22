# GatewayOps Bug Fix Report

## P10 — Single-day date filter returns no results

**Severity:** Medium
**Affected endpoint:** `GET /api/v1/logs`

### Root Cause

- PostgreSQL reads a date such as `2024-06-01` as midnight. With the same start
  and end date, the filter covered only that one instant.
- Longer ranges had the same problem and missed almost all of the last day.
- A start or end date used alone was ignored.
- The logs page had no date inputs, although the README describes a date filter.

### Impact

Users could not view the logs for a specific day.

### The Fix

```diff
-    if (from && to) {
-      query = query.whereBetween('created_at', [from, to]);
+    if (from) {
+      query = query.where('created_at', '>=', isDateOnly(from) ? startOfUtcDay(from) : from);
+    }
+
+    if (to) {
+      // A bare end date includes that whole day, so stop just before the next one.
+      query = isDateOnly(to)
+        ? query.where('created_at', '<', startOfUtcDay(to, 1))
+        : query.where('created_at', '<=', to);
     }
```

- An end date now includes the whole day. Full timestamps still match exactly.
- Added From and To date inputs to the logs page.
- Days are in UTC, the same as the database.

### Verification

Checked against the running API and 10,000 seeded logs, all from 2026-12-22:

| Filter | Before | After | Expected |
|---|---:|---:|---:|
| Dec 22 to Dec 22 | 0 | 10,000 | 10,000 |
| Dec 21 to Dec 22 | 0 | 10,000 | 10,000 |
| From Dec 23 only | 10,000 | 0 | 0 |

- [x] On a temporary database, logs at 00:00:00 and 23:59:59.999 were included,
  and logs just outside the day were not.
- [x] Month end, empty day, exact timestamps and one-sided ranges were correct.
- [x] In Chrome, the new date inputs changed the total to match the selected day.
- [x] The API and web builds pass.

The logs page needs the P2 fix to display rows, so the browser check used the record total.

### Prevention

- Check date filters with the same start and end date.
- For whole days, use "before the next day" instead of "up to this date".
