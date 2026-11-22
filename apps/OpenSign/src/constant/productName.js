// SPDX-License-Identifier: AGPL-3.0-only
// Fork addition: the product is presented under a neutral name. It can be
// set at runtime with REACT_APP_PRODUCT_NAME; the default is "MICRXN Sign".
export const PRODUCT_NAME =
  (window?.RUNTIME_ENV?.REACT_APP_PRODUCT_NAME || "").trim() || "MICRXN Sign";

// A plain wordmark used wherever the application shows its logo.
const escapeXml = (value) =>
  value.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const PRODUCT_LOGO = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="250" height="66" viewBox="0 0 250 66"><text x="0" y="44" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="700" fill="#1f2937">${escapeXml(PRODUCT_NAME)}</text></svg>`
)}`;
