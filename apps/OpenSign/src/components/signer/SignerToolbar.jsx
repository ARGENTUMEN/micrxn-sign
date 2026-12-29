// SPDX-License-Identifier: AGPL-3.0-only
// Fork addition: the controls of the signing page for a signer who came
// through a signing link: pages, zoom, download, decline and sign, with text
// labels and at every width.
import { useTranslation } from "react-i18next";

function SignerToolbar({
  pageNumber,
  allPages,
  changePage,
  zoomIn,
  zoomOut,
  onDownload,
  onCertificate,
  onDecline,
  onSign,
  signLabel,
  message
}) {
  const { t } = useTranslation();
  return (
    <>
      {message && (
        <p className="msign-banner" role="status" data-testid="signer-banner">
          {message}
        </p>
      )}
      <div className="msign-toolbar">
        <div className="msign-group">
          <button
            type="button"
            className="op-btn msign-square"
            aria-label={t("signer.previous-page")}
            disabled={pageNumber <= 1}
            onClick={() => changePage(-1)}
          >
            ↑
          </button>
          <span className="msign-pages">
            {t("signer.page-of", {
              page: pageNumber || 1,
              total: allPages || "–"
            })}
          </span>
          <button
            type="button"
            className="op-btn msign-square"
            aria-label={t("signer.next-page")}
            disabled={!allPages || pageNumber >= allPages}
            onClick={() => changePage(1)}
          >
            ↓
          </button>
        </div>
        <div className="msign-group">
          <button
            type="button"
            className="op-btn msign-square"
            aria-label={t("zoom-out")}
            onClick={zoomOut}
          >
            −
          </button>
          <button
            type="button"
            className="op-btn msign-square"
            aria-label={t("zoom-in")}
            onClick={zoomIn}
          >
            +
          </button>
          <button type="button" className="op-btn" onClick={onDownload}>
            {t("download")}
          </button>
          {onCertificate && (
            <button type="button" className="op-btn" onClick={onCertificate}>
              {t("certificate")}
            </button>
          )}
        </div>
      </div>
      {(onDecline || onSign) && (
        <div className="msign-actions" data-tut="reactourFifth">
          {onDecline && (
            <button
              type="button"
              className="op-btn msign-decline"
              onClick={onDecline}
            >
              {t("decline")}
            </button>
          )}
          {onSign && (
            <button
              type="button"
              data-tut="reactourThird"
              className="op-btn op-btn-primary"
              onClick={onSign}
            >
              {signLabel}
            </button>
          )}
        </div>
      )}
    </>
  );
}

export default SignerToolbar;
