# Endpoints

Every endpoint lives under `BASE_URL` and returns JSON.

## Orders

`GET /v2/orders` lists orders, newest first. Filter with `status` and `createdAfter`, and page with the `cursor` the previous page returned.

## Items

`GET /v2/items` lists the items of an order. Items are returned in the order they were added.

## Deprecated v1 endpoints

The `/v1` endpoints answer `410 Gone`. They are listed here only so that old logs can be read.

## Rate limits

Each API key can make 100 requests per second. Over the limit, the API answers `429` with a `Retry-After` header.
