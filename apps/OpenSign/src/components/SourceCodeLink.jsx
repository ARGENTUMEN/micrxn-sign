// Fork addition (AGPL-3.0 section 13): every page, including the pages a
// signer sees, offers a link to the Corresponding Source of the running
// version. The URL is supplied at runtime through REACT_APP_SOURCE_CODE_URL.
import { getEnv } from "../constant/Utils";

function SourceCodeLink() {
  const url = (getEnv()?.REACT_APP_SOURCE_CODE_URL || "").trim();
  const isHttp = /^https?:\/\//i.test(url);
  return (
    <div
      data-testid="source-code-link"
      className="fixed bottom-1 left-2 z-[60] text-[11px] bg-base-100/90 px-2 py-[2px] rounded shadow"
    >
      {isHttp ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="underline">
          Source code (AGPL-3.0)
        </a>
      ) : (
        <span title="REACT_APP_SOURCE_CODE_URL is not configured">
          Source code (AGPL-3.0): ask the operator of this service
        </span>
      )}
    </div>
  );
}

export default SourceCodeLink;
