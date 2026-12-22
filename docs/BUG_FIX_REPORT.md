# GatewayOps Bug Fix Report

## P1 — Investigating inflated dashboard request totals

**Status:** Investigation completed; regression tests passed.

**Outcome:** The reported 15–20% inflation did not reproduce in the all-time count. PostgreSQL and the summary API both returned **10,000** requests.

### Root cause investigation

For June 1 at 00:00 UTC through June 2 at 00:00 UTC, 2024, PostgreSQL counted **0** rows while the API returned **10,000**.

Redis held the all-time summary under a static cache key shared by every date range.

With P3's range-specific cache change, consecutive all-time, June, and all-time requests returned:

**10,000 → 0 → 10,000**

This confirmed the observed date-range discrepancy was caused by cache isolation rather than incorrect database aggregation. The cache change belongs to P3.

### Resolution

- Retained the existing aggregation query because it returned correct results.
- Added automated regression coverage to prevent future aggregation defects.
- Addressed the related cache discrepancy separately under P3.

### Regression coverage

The metrics repository counts rows in `api_logs` and applies the supplied date bounds.

The regression test calls the repository directly against a disposable PostgreSQL database. Two logs with fixed UTC timestamps provide independently known expected counts.

| Query | Expected | Observed | Result |
|---|---:|---:|---|
| All time | 2 | 2 | PASS |
| Window containing one log | 1 | 1 | PASS |
| Empty window | 0 | 0 | PASS |

### Validation

- API production build: Passed.
- Repository-level regression tests: 3/3 passed.
- API-level cache isolation: Verified with P3's cache change.

### Conclusion

No modification to the existing aggregation query was necessary. The investigation established correct repository behavior and identified the relationship between the observed dashboard discrepancy and P3's Redis cache implementation.