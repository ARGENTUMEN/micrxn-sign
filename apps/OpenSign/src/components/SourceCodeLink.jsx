// Fork addition (AGPL-3.0 section 13): every page, including the pages a
// signer sees, offers a link to the Corresponding Source of the running
// version. The URL can be overridden at runtime with
// REACT_APP_SOURCE_CODE_URL (for example to point at an exact commit).
import { getEnv } from "../constant/Utils";

const DEFAULT_SOURCE_CODE_URL = "https://github.com/ARGENTUMEN/micrxn-sign";

function SourceCodeLink() {
  const configured = (getEnv()?.REACT_APP_SOURCE_CODE_URL || "").trim();
  const url = /^https?:\/\//i.test(configured)
    ? configured
    : DEFAULT_SOURCE_CODE_URL;
  return (
    <div
      data-testid="source-code-link"
      className="fixed bottom-1 left-2 z-[60] text-[11px] bg-base-100/90 px-2 py-[2px] rounded shadow"
    >
      <a href={url} target="_blank" rel="noopener noreferrer" className="underline">
        Source code (AGPL-3.0)
      </a>
    </div>
  );
}

export default SourceCodeLink;
