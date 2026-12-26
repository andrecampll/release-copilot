# Upgrading

This guide lists what you need to change when you move to a new major version.

## From 2.x to 3.0

### Removed the v1 endpoints

The client no longer calls the `/v1` endpoints, and the server answers them with `410 Gone`. Replace `lumen.v1.orders` with `lumen.orders`, which calls `/v2/orders`. The responses keep the same fields, except that `created` is now an ISO 8601 string instead of a Unix timestamp.

### Sessions expire after 12 hours

Sessions used to last until the user signed out. They now expire after 12 hours, and an expired session makes every call fail with `401 session_expired`. Catch that error and sign the user in again, or call `lumen.auth.refresh()` before the session ends.

### Settings moved to release.json

The client now reads its settings from `release.json` at the project root instead of `.lumenrc`. Move each key over unchanged; the client stops reading `.lumenrc` in this version.

## From 1.x to 2.0

### Renamed `SITE_URL` to `BASE_URL`

Rename the `SITE_URL` environment variable to `BASE_URL`. The client ignores `SITE_URL` from 2.0 on.

### Node.js 18 is required

Lumen 2.0 dropped Node.js 16. Upgrade to Node.js 18 or later before you install it.
