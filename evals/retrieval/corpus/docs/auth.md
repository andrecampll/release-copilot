# Authentication

The client authenticates every request with an API key or a user session.

## API keys

Create an API key in the dashboard and pass it as `apiKey`, or set `LUMEN_API_KEY`. Keys are scoped to one workspace and can be revoked at any time.

## Sessions

Interactive apps can sign users in with `lumen.auth.signIn()`, which stores a session token in the session store you configure. Sessions last 12 hours; call `lumen.auth.refresh()` to extend one before it ends.

## Rotating keys

Create the new key first, deploy it, then revoke the old one. Both keys work until you revoke the old key.
