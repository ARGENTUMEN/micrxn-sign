// SPDX-License-Identifier: AGPL-3.0-only
// Fork addition: the full-page messages a signer can end up on. Each one says
// what happened and what to do next.
import { useTranslation } from "react-i18next";
import useSignerPage, { signerLink } from "./useSignerPage";

const TONE = {
  signed: "ok",
  completed: "ok",
  "declined-by-you": "info",
  declined: "info",
  revoked: "info",
  unavailable: "info",
  "bad-link": "info",
  expired: "info",
  session: "info",
  error: "warn"
};

function SignerNotice({ kind, detail, children }) {
  const { t } = useTranslation();
  useSignerPage();
  const tone = TONE[kind] || "info";
  const back = signerLink();
  return (
    <main className="msign-page">
      <section
        className="msign-card msign-notice"
        data-testid={`signer-notice-${kind}`}
        role={tone === "warn" ? "alert" : "status"}
      >
        <span className={`msign-badge msign-badge-${tone}`} aria-hidden="true">
          {tone === "ok" ? "✓" : tone === "warn" ? "!" : "i"}
        </span>
        <h1>{t(`signer.notice.${kind}.title`)}</h1>
        <p>{t(`signer.notice.${kind}.text`)}</p>
        {detail && <p>{detail}</p>}
        {children}
        {kind === "session" && back && (
          <button
            type="button"
            className="op-btn op-btn-primary"
            onClick={() => window.location.assign(back)}
          >
            {t("signer.back-to-link")}
          </button>
        )}
        {kind === "error" && (
          <button
            type="button"
            className="op-btn op-btn-primary"
            onClick={() => window.location.reload()}
          >
            {t("signer.retry")}
          </button>
        )}
      </section>
    </main>
  );
}

export default SignerNotice;
