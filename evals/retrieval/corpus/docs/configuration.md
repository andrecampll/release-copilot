# Configuration

The client reads its settings from `release.json`, then from environment variables, then from the options passed to `new Lumen()`. Later sources win.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `LUMEN_API_KEY` | none | The API key the client sends. |
| `BASE_URL` | `https://api.lumen.dev` | Where the API lives. |
| `LUMEN_LOG_LEVEL` | `warn` | How much the client logs. |

## Retries and timeouts

Requests that time out, and requests that fail with 429 or a 5xx status, are retried up to three times with exponential backoff. Set `retries: 0` to turn retries off, and `timeoutMs` to change the 10-second timeout per attempt.

## Logging

Pass `logger` to send the client's logs to your own logger. Logs never include API keys or request bodies.

## Proxy

Set `HTTPS_PROXY` to send requests through a proxy. The client honours `NO_PROXY` for hosts that should bypass it.
