# GatewayOps Bug Fix Report

## P5 — Incorrect requests per minute

The rate-limit summary rounded the observation duration down to whole minutes,
then rounded the result down again. This inflated RPM for the 90-second test
and returned zero for a 30-second window.

The [repository](../apps/api/src/repositories/rateLimits.repository.ts)
now uses `request count × 60 / elapsed seconds` for positive durations.
Zero-duration windows return zero. The existing numeric API field retains
fractional precision.

| Window for 1,000 requests | Before (RPM) | After (RPM) |
|---|---:|---:|
| 90 seconds | 1,000 | approximately 666.67 |
| 30 seconds | 0 | 2,000 |
| 0 seconds | 0 | 0 |

The API build passed. The [regression test](../apps/api/tests/p5-rate-limit-rpm.test.cjs)
used a disposable PostgreSQL database. Two cases failed before the formula
change and all three passed afterward. Run it from the repository root:

```bash
npm --prefix apps/api run build && node --test apps/api/tests/p5-rate-limit-rpm.test.cjs
```
