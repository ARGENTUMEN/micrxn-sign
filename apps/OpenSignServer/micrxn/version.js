// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: which source this server was built from.
// MICRXN_SIGN_COMMIT is baked into the image at build time; the public
// version endpoint and the source links in e-mails are derived from it.
const DEFAULT_SOURCE_URL = 'https://github.com/ARGENTUMEN/micrxn-sign';
const BASE_COMMIT = 'f430730903ce988d98fec1f407321cbefa2ed9e8';

const clean = value => String(value || '').trim();

export function buildCommit() {
  const commit = clean(process.env.MICRXN_SIGN_COMMIT).toLowerCase();
  return /^[0-9a-f]{7,40}$/.test(commit) ? commit : '';
}

export function sourceBaseUrl() {
  const url = clean(process.env.MICRXN_SOURCE_CODE_URL || process.env.REACT_APP_SOURCE_CODE_URL);
  return /^https?:\/\//i.test(url) ? url.replace(/\/+$/, '') : DEFAULT_SOURCE_URL;
}

// Link to the exact commit when it is known and the host layout is GitHub's.
export function sourceLink() {
  const base = sourceBaseUrl();
  const commit = buildCommit();
  return commit && /^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(base) ? `${base}/tree/${commit}` : base;
}

export function versionInfo() {
  return {
    name: 'micrxn-sign',
    base: 'OpenSign v3.2.0',
    baseCommit: BASE_COMMIT,
    commit: buildCommit() || null,
    // true when the image was built without MICRXN_SIGN_COMMIT: the running
    // source cannot be named
    unidentifiedBuild: !buildCommit(),
    sourceUrl: sourceBaseUrl(),
    sourceLink: sourceLink(),
    license: 'AGPL-3.0',
  };
}
