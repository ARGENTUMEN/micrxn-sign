// SPDX-License-Identifier: AGPL-3.0-only
// Fork addition: marks the pages a signer sees, so that src/styles/signer.css
// applies to them and to nothing else.
import { useLayoutEffect } from "react";
import "../../styles/signer.css";

const LINK_KEY = "msign.link";

export default function useSignerPage(active = true) {
  useLayoutEffect(() => {
    if (!active) return undefined;
    document.documentElement.classList.add("msign-signer");
    return () => document.documentElement.classList.remove("msign-signer");
  }, [active]);
}

// The signer's own link is kept for this tab only, to offer a way back after
// the session has ended.
export const rememberSignerLink = (path) => {
  try {
    sessionStorage.setItem(LINK_KEY, path);
  } catch {
    // no storage: the way back is the e-mail
  }
};
export const signerLink = () => {
  try {
    const path = sessionStorage.getItem(LINK_KEY) || "";
    return /^\/login\/msl_[A-Za-z0-9_-]{43}$/.test(path) ? path : "";
  } catch {
    return "";
  }
};

// The server ends the session when a signer signs or declines; nothing of it
// stays in this browser.
export const forgetSignerSession = () => {
  const appId = localStorage.getItem("parseAppId");
  [
    "accesstoken",
    "UserInformation",
    "Extand_Class",
    "signer",
    `Parse/${appId}/currentUser`
  ].forEach((key) => localStorage.removeItem(key));
};
