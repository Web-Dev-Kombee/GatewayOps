# GatewayOps Bug Fix Report

## P7 — API logs endpoint is slow at scale

**Severity:** High
**Affected endpoint:** `GET /api/v1/logs`

### Root Cause

- `LogsRepository.findAll()` ran one extra query per returned log to find its
  service name (an N+1 query problem).
- No index covered service and status together, although users filter by both.

### Impact

Response time and database load grew with the number of logs requested.

### The Fix

- Load all service names for the page in one query.
- Add an index on `(service_id, status_code, created_at DESC)`.

```diff
+    const serviceIds = [...new Set(logs.map((log) => log.service_id))];
+    const services = await db('services').select('id', 'name').whereIn('id', serviceIds);
+    const serviceNames = new Map(services.map((record) => [record.id, record.name]));
     for (const log of logs) {
-      const service = await db('services').where('id', log.service_id).first();
-      (log as any).service_name = service?.name;
+      log.service_name = serviceNames.get(log.service_id);
     }
```

Docker runs the SQL schema files only for a new database. For an existing one, run:

```bash
docker compose exec postgres psql -U gatewayops -d gatewayops -c "CREATE INDEX IF NOT EXISTS idx_api_logs_service_status_created ON api_logs (service_id, status_code, created_at DESC);"
```

### Verification

Measured on the seeded database of 10,000 logs:

| Rows requested | Before | After |
|---:|---:|---:|
| 10 | 0.013s | 0.003s |
| 1,000 | 0.076s | 0.016s |
| 5,000 | 0.313s | 0.039s |

- [x] All 5,000 returned logs had the correct service name.
- [x] The PostgreSQL query plan uses the new index.
- [x] The API build and the regression test pass.

The reported 8–15 second delay did not reproduce on this dataset. The extra
query per log was confirmed in the code and removed.

```bash
npm --prefix apps/api run build && node --test apps/api/tests/p7-logs-performance.test.cjs
```

### Prevention

- Test that list endpoints do not run more queries as the page size grows.
- Check query plans when adding new filters.
