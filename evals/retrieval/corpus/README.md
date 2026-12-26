# Lumen

Lumen is a TypeScript client for the Lumen orders API. It handles authentication, retries and pagination for you.

## Installation

```sh
npm install lumen-client
```

Lumen needs Node.js 18 or later.

## Quick start

```ts
import { Lumen } from 'lumen-client';

const lumen = new Lumen({ apiKey: process.env.LUMEN_API_KEY });
const orders = await lumen.orders.list({ status: 'open' });
```

## Configuration

Most settings have sensible defaults. See [Configuration](docs/configuration.md) for every option, including retries, timeouts, logging and proxies.

## Documentation

- [Authentication](docs/auth.md)
- [Endpoints](docs/api/endpoints.md)
- [Upgrading between major versions](docs/upgrading.md)
- [Releasing](docs/releasing.md), for maintainers

## License

MIT
