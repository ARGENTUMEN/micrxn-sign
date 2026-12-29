// SPDX-License-Identifier: AGPL-3.0-only
// Fork addition (AGPL-3.0 section 13): every page, including the pages a
// signer sees, offers a link to the Corresponding Source of the running
// version. The server reports the commit it was built from; when it is known
// the link points at that exact commit. REACT_APP_SOURCE_CODE_URL overrides
// the repository URL.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getEnv } from "../constant/Utils";
import { serverUrl_fn } from "../constant/appinfo";

const DEFAULT_SOURCE_CODE_URL = "https://github.com/ARGENTUMEN/micrxn-sign";
const isHttp = (value) => /^https?:\/\//i.test(value || "");

function SourceCodeLink() {
  const { t } = useTranslation();
  const configured = (getEnv()?.REACT_APP_SOURCE_CODE_URL || "").trim();
  const [version, setVersion] = useState(null);
  useEffect(() => {
    let active = true;
    fetch(`${serverUrl_fn()}/micrxn-sign/version`)
      .then((res) => (res.ok ? res.json() : null))
      .then((info) => active && setVersion(info))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const base = (
    isHttp(configured)
      ? configured
      : isHttp(version?.sourceUrl)
        ? version.sourceUrl
        : DEFAULT_SOURCE_CODE_URL
  ).replace(/\/+$/, "");
  const commit = /^[0-9a-f]{7,40}$/.test(version?.commit || "")
    ? version.commit
    : "";
  const url =
    commit && /^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(base)
      ? `${base}/tree/${commit}`
      : base;
  return (
    <div
      data-testid="source-code-link"
      className="fixed bottom-1 left-2 z-[60] text-[11px] bg-base-100/90 px-2 py-[2px] rounded shadow"
    >
      <a href={url} target="_blank" rel="noopener noreferrer" className="underline">
        {t("signer.source-code")}{commit ? ` (${commit.slice(0, 7)})` : ""}
      </a>
      <span> · {t("signer.based-on")}</span>
    </div>
  );
}

export default SourceCodeLink;
