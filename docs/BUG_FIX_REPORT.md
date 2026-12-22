# GatewayOps Bug Fix Report

## P6 — Failed-login count

Both authentication statistics and the dashboard counted only `login_failure`.
Updated both queries to also count `failed_login`. With two failure events
and one successful login, both counts changed from 1 to 2. The API build
passed, and both regression cases passed against disposable PostgreSQL.