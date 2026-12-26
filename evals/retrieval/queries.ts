/**
 * Labeled queries for the docs search, over the corpus in ./corpus (the docs of a fictional client
 * library). Each query lists the sections that answer it, as the links search_docs returns. Queries are
 * written the way the agent searches: commit subjects of breaking changes, and questions about the
 * repository's release notes conventions.
 */
export interface RetrievalQuery {
  id: string;
  query: string;
  relevant: string[];
}

export const QUERIES: RetrievalQuery[] = [
  { id: 'v1-subject', query: 'feat(api)!: remove the v1 endpoints', relevant: ['docs/upgrading.md#removed-the-v1-endpoints'] },
  { id: 'v1-guide', query: 'migration guide for removing the v1 endpoints', relevant: ['docs/upgrading.md#removed-the-v1-endpoints'] },
  {
    // The subject alone does not say what breaks; the commit's BREAKING CHANGE footer ("sessions now expire
    // after 12 hours", the session-expiry query) does, and list_unreleased_changes returns it.
    id: 'session-store-subject',
    query: 'upgrade guide: replace the session store',
    relevant: ['docs/upgrading.md#sessions-expire-after-12-hours'],
  },
  { id: 'session-expiry', query: 'sessions expire after 12 hours', relevant: ['docs/upgrading.md#sessions-expire-after-12-hours'] },
  {
    id: 'release-json-subject',
    query: 'feat(config)!: read settings from release.json',
    relevant: ['docs/upgrading.md#settings-moved-to-releasejson'],
  },
  { id: 'base-url', query: 'rename SITE_URL to BASE_URL', relevant: ['docs/upgrading.md#renamed-site_url-to-base_url'] },
  { id: 'node-version', query: 'drop support for Node.js 16', relevant: ['docs/upgrading.md#nodejs-18-is-required'] },
  { id: 'notes-how', query: 'how release notes are written', relevant: ['docs/releasing.md#release-notes'] },
  { id: 'notes-format', query: 'release notes sections and format', relevant: ['docs/releasing.md#release-notes'] },
  { id: 'notes-breaking', query: 'release notes conventions for breaking changes', relevant: ['docs/releasing.md#release-notes'] },
  { id: 'versioning', query: 'semantic versioning policy', relevant: ['docs/releasing.md#versioning'] },
  { id: 'retries', query: 'fix(client): retry requests that time out', relevant: ['docs/configuration.md#retries-and-timeouts'] },
  { id: 'proxy', query: 'send requests through a proxy', relevant: ['docs/configuration.md#proxy'] },
  { id: 'commit-format', query: 'commit message format', relevant: ['CONTRIBUTING.md#commit-messages'] },
  { id: 'api-key', query: 'where do I get an API key', relevant: ['docs/auth.md#api-keys'] },
  { id: 'rate-limit', query: 'rate limit 429 Retry-After', relevant: ['docs/api/endpoints.md#rate-limits'] },
  { id: 'publish', query: 'publish a new version to npm', relevant: ['docs/releasing.md#publishing'] },
  { id: 'env-vars', query: 'environment variables', relevant: ['docs/configuration.md#environment-variables'] },
];
