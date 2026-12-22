# GatewayOps Bug Fix Report

## P4 — Combined filters return wrong results

**Severity:** Medium
**Affected endpoint:** `GET /api/v1/logs`

### Root Cause

- The status filter used `orWhere`, so logs matched the service **or** the status.
- The "5xx" option sends `statusCode=5`, which was compared as an exact status.
  No log has status 5, so the option had no effect.
- An unknown service was ignored, so logs from every service were returned.

### Impact

Users could not isolate errors for one service.

### The Fix

```diff
     if (service) {
-      const serviceRecord = await db('services').where('slug', service).first();
-      if (serviceRecord) {
-        query = query.where('service_id', serviceRecord.id);
-      }
+      query = query.where('service_id', db('services').select('id').where('slug', service));
     }

     if (statusCode) {
-      query = query.orWhere('status_code', statusCode);
+      // A single digit selects a status class: 5 matches 500-599.
+      query = statusCode >= 1 && statusCode <= 5
+        ? query.whereBetween('status_code', [statusCode * 100, statusCode * 100 + 99])
+        : query.where('status_code', statusCode);
     }
```

### Verification

Compared the running API with SQL on 10,000 seeded logs:

| Filter | Before | After | SQL |
|---|---:|---:|---:|
| Payment Service + 5xx | 2,000 | 200 | 200 |
| Payment Service + status 548 | 2,100 | 0 | 0 |
| 5xx only | 0 | 1,000 | 1,000 |
| Unknown service | 10,000 | 0 | 0 |

- [x] 12 filter combinations matched SQL, including search and date range.
- [x] Exact codes such as `547` still work.
- [x] The API build passes.

The logs page needs the P2 fix to display rows, so this fix was checked through the API.

### Prevention

- Test filters together as well as one at a time.
- Avoid `orWhere` when building a query from optional filters.
