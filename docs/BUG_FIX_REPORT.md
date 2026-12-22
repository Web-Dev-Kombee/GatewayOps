
# GatewayOps Bug Fix Report

## P8 — Require admin access to detailed metrics

**Severity:** Critical  
**Area:** Backend authorization  
**Endpoint:** `GET /api/v1/metrics/admin/detailed`

### Expected and observed behavior

Only an authenticated administrator should receive detailed metrics. Before
the fix, the route returned HTTP 200 in all four credential cases tested.

| Credential case | Expected | Before fix | After fix |
|---|---:|---:|---:|
| Missing credentials | 401 | 200 | 401 |
| Invalid credentials | 401 | 200 | 401 |
| Authenticated viewer | 403 | 200 | 403 |
| Authenticated admin | 200 | 200 | 200 |

### Root cause

Express runs route handlers in registration order. The detailed metrics route
registered the controller before the role guard. The controller sent its
response, so the guard never ran. The route also omitted the authentication
middleware that populates `req.user`.

### Fix and scope

Updated `apps/api/src/routes/metrics.routes.ts` to run the existing handlers
in this order:

1. `authMiddleware` verifies the caller’s credentials.
2. `roleGuard('admin')` checks the authenticated caller’s role.
3. The controller returns the detailed metrics.

Applying the check to this route preserves public access to the dashboard’s
ordinary metrics endpoints.

### Regression test and verification

Added `apps/api/tests/p8-admin-access.test.cjs`. The test exercises the real
Express route with a stubbed metrics service and test-only credentials. It
checks the HTTP status for each case and verifies that only the authorized
admin request calls the metrics service.

Run from the project root:

```bash
npm --prefix apps/api run build && node --test apps/api/tests/p8-admin-access.test.cjs
```

Before the fix, the three access-denial cases failed and the admin case
passed. After the fix, all four cases passed. Node reported **5 passed,
0 failed**, including the parent test.

### Prevention

Run this route-level regression test whenever the metrics router or its
authentication and authorization middleware changes. It covers middleware
ordering as well as the response codes.


