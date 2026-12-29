import { PRODUCT_NAME } from "../constant/productName";
import { useState, useEffect, useRef } from "react";
import { useNavigate, useParams } from "react-router";
import axios from "axios";
import {
  emailRegex,
} from "../constant/const";
import {
  contractUsers,
  saveLanguageInLocal
} from "../constant/Utils";
import { appInfo } from "../constant/appinfo";
import Parse from "parse";
import { useTranslation } from "react-i18next";
import SelectLanguage from "../components/pdf/SelectLanguage";
import LoaderWithMsg from "../primitives/LoaderWithMsg";
import SignerNotice from "../components/signer/SignerNotice";
import useSignerPage, {
  rememberSignerLink
} from "../components/signer/useSignerPage";
import { LANGUAGE_CHOICE_KEY } from "../i18n";

// The step survives a reload of the tab: on a phone, going to the mail app to
// read the code often reloads the page.
const STEP_KEY = "msign.code-step";
const STEP_MS = 10 * 60 * 1000;
const readStep = (contactId) => {
  try {
    const step = JSON.parse(sessionStorage.getItem(STEP_KEY) || "null");
    return step?.contactId === contactId && Date.now() - step.at < STEP_MS;
  } catch {
    return false;
  }
};
const saveStep = (contactId) => {
  try {
    sessionStorage.setItem(
      STEP_KEY,
      JSON.stringify({ contactId, at: Date.now() })
    );
  } catch {
    // no storage: a reload starts again at "send me a code"
  }
};
// The server locks a signer out after this many wrong codes (its default) and
// deliberately never says so; the page counts its own attempts to explain it.
const ATTEMPTS_BEFORE_LOCK = 5;

function GuestLogin() {
  const { t, i18n } = useTranslation();
  useSignerPage();
  const codeInput = useRef(null);
  const [notice, setNotice] = useState("");
  const [codeError, setCodeError] = useState("");
  const [codeInfo, setCodeInfo] = useState("");
  const [failures, setFailures] = useState(0);
  const { id, userMail, contactBookId, base64url } = useParams();
  const navigate = useNavigate();
  const [email, setEmail] = useState(
    userMail?.toLowerCase()?.replace(/\s/g, "")
  );
  const [OTP, setOTP] = useState("");
  const [EnterOTP, setEnterOtp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isLoading, setIsLoading] = useState({
    isLoad: true,
    message: t("loading-mssg")
  });
  const [documentId, setDocumentId] = useState(id);
  const [contactId, setContactId] = useState(contactBookId);
  const [sendmail, setSendmail] = useState();
  // Fork addition: opaque signing-link token issued by the server.
  const [linkToken, setLinkToken] = useState("");
  const [contact, setContact] = useState({
    name: "",
    phone: "",
    email: "",
    jobTitle: "",
    company: ""
  });
  const [isOptionalDetails, setIsOptionalDetails] = useState(false);

  const navigateToDoc = async (docId, contactId) => {
    try {
      const docDetails = await Parse.Cloud.run("getDocument", {
        docId: docId
      });
      if (!docDetails.error) {
        if (sendmail === "false") {
          navigate(
            `/load/recipientSignPdf/${docId}/${contactId}?sendmail=${sendmail}`
          );
        } else {
          navigate(`/load/recipientSignPdf/${docId}/${contactId}`);
        }
        return true;
      } else {
        setIsLoading({ isLoad: false });
        return false;
      }
    } catch (err) {
      console.log("err while getting doc", err);
      return false;
    }
  };

  useEffect(() => {
    handleServerUrl();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  //function generate serverUrl and parseAppId from url and save it in local storage
  const handleServerUrl = async () => {
    const favicon = localStorage.getItem("favicon");

    const language = localStorage.getItem(LANGUAGE_CHOICE_KEY);
    localStorage.clear(); // Clears everything
    if (language) localStorage.setItem(LANGUAGE_CHOICE_KEY, language);
    if (favicon) localStorage.setItem("favicon", favicon);
    localStorage.setItem(
      "appname",
        PRODUCT_NAME
    );
    //save isGuestSigner true in local to handle login flow header in mobile view
    localStorage.setItem("isGuestSigner", true);
    saveLanguageInLocal(i18n);
    const parseId = appInfo.appId;
    const newServer = `${appInfo.baseUrl}/`;
    localStorage.setItem("baseUrl", newServer);
    localStorage.setItem("parseAppId", parseId);
    //this condition is used decode base64 to string and get userEmail,documentId, contactBoookId data.
    if (!id && /^msl_[A-Za-z0-9_-]{20,}$/.test(base64url || "")) {
      // Fork addition: the link carries an unguessable token; the server
      // resolves it to the document and the signer it was issued for.
      try {
        const link = await Parse.Cloud.run("resolvesignlink", {
          token: base64url
        });
        if (link.closed) {
          setNotice(link.closed.toLowerCase());
          return;
        }
        rememberSignerLink(window.location.pathname);
        setLinkToken(base64url);
        setDocumentId(link.docId);
        setContact((prev) => ({ ...prev, email: link.email }));
        setEmail(link.email);
        setContactId(link.contactId);
        setEnterOtp(readStep(link.contactId));
        await navigateToDoc(link.docId, link.contactId);
      } catch (err) {
        console.log("Err in resolve signing link", err?.code);
        // 101: the server does not know the link, or its deadline passed
        setNotice(err?.code === 101 ? "bad-link" : "error");
      }
    } else if (!id) {
      //`atob` function is used to decode base64
      let decodebase64;
      try {
        decodebase64 = atob(base64url);
      } catch {
        setNotice("bad-link");
        return;
      }
      //split url in array from '/'
      const checkSplit = decodebase64.split("/");
      setDocumentId(checkSplit[0]);
      setContact((prev) => ({
        ...prev,
        email: checkSplit[1]?.toLowerCase()?.replace(/\s/g, "")
      }));
      setEmail(checkSplit[1]?.toLowerCase()?.replace(/\s/g, ""));
      const contactId = checkSplit?.[2];
      setSendmail(checkSplit[3]);
      if (!contactId) {
        const params = {
          email: checkSplit[1]?.toLowerCase()?.replace(/\s/g, ""),
          docId: checkSplit[0]
        };
        try {
          const linkContactRes = await Parse.Cloud.run(
            "linkcontacttodoc",
            params
          );
          setContactId(linkContactRes?.contactId);
          await navigateToDoc(checkSplit[0], linkContactRes?.contactId);
        } catch (err) {
          setIsLoading({ isLoad: false });
          console.log("Err in link ext contact", err);
        }
      } else {
        setContactId(checkSplit[2]);
        await navigateToDoc(checkSplit[0], checkSplit[2]);
      }
    }
  };

  const isTooMany = (err) =>
    err?.response?.status === 429 ||
    /too many requests/i.test(`${err?.message || ""}`);

  //send email OTP function
  const SendOtp = async () => {
    setLoading(true);
    setCodeError("");
    setCodeInfo("");
    setEmail(email?.toLowerCase()?.replace(/\s/g, ""));
    try {
      const params = {
        email: email?.toLowerCase()?.replace(/\s/g, "")?.toString(),
        docId: documentId,
        ...(linkToken ? { token: linkToken } : {})
      };
      const Otp = await Parse.Cloud.run("SendOTPMailV1", params);
      if (Otp) {
        if (EnterOTP) setCodeInfo(t("signer.code-resent"));
        saveStep(contactId);
        setOTP("");
        setEnterOtp(true);
      }
    } catch (error) {
      setCodeError(
        t(isTooMany(error) ? "signer.too-many" : "something-went-wrong-mssg")
      );
    } finally {
      setLoading(false);
    }
  };

  //verify OTP send on via email
  const VerifyOTP = async (e) => {
    e.preventDefault();
    setCodeInfo("");
    if (!/^\d{6}$/.test(OTP)) {
      setCodeError(t("signer.code-format"));
      codeInput.current?.focus();
      return;
    }
    const serverUrl = localStorage.getItem("baseUrl");
    const parseId = localStorage.getItem("parseAppId");
    setCodeError("");
    setLoading(true);
    try {
      const url = `${serverUrl}functions/AuthLoginAsMail`;
      const headers = {
        "Content-Type": "application/json",
        "X-Parse-Application-Id": parseId
      };
      const body = {
        email: email?.toLowerCase()?.replace(/\s/g, ""),
        otp: OTP,
        docId: documentId,
        ...(linkToken ? { token: linkToken } : {})
      };
      const user = await axios.post(url, body, { headers: headers });
      const _user = user.data.result;
      if (!_user?.sessionToken) {
        const count = failures + 1;
        setFailures(count);
        setOTP("");
        setCodeError(
          t(
            count >= ATTEMPTS_BEFORE_LOCK
              ? "signer.code-locked"
              : "signer.code-wrong"
          )
        );
        setLoading(false);
        setTimeout(() => codeInput.current?.focus(), 0);
        return;
      }
      await Parse.User.become(_user.sessionToken);
      localStorage.setItem("accesstoken", _user.sessionToken);
      localStorage.setItem("UserInformation", JSON.stringify(_user));
      localStorage.setItem(
        `Parse/${parseId}/currentUser`,
        JSON.stringify(_user)
      );
      const contractUserDetails = await contractUsers();
      if (contractUserDetails && contractUserDetails.length > 0) {
        localStorage.setItem(
          "Extand_Class",
          JSON.stringify(contractUserDetails)
        );
      }
      sessionStorage.removeItem(STEP_KEY);
      setLoading(false);
      if (sendmail === "false") {
        navigate(
          `/load/recipientSignPdf/${documentId}/${contactId}?sendmail=${sendmail}`
        );
      } else {
        navigate(`/load/recipientSignPdf/${documentId}/${contactId}`);
      }
    } catch (error) {
      console.log("err ", error?.message);
      setCodeError(
        t(isTooMany(error) ? "signer.too-many" : "something-went-wrong-mssg")
      );
      setLoading(false);
    }
  };

  const handleUserData = async (e) => {
    e.preventDefault();
    if (!emailRegex.test(contact.email?.toLowerCase()?.replace(/\s/g, ""))) {
      alert(t("valid-email-alert"));
    } else {
      const params = { ...contact, docId: documentId };
      try {
        setLoading(true);
        const linkContactRes = await Parse.Cloud.run(
          "linkcontacttodoc",
          params
        );
        setContactId(linkContactRes.contactId);
        const IsEnableOTP = await navigateToDoc(
          documentId,
          linkContactRes.contactId
        );
        if (!IsEnableOTP) {
          setEnterOtp(true);
          await SendOtp();
        }
      } catch (err) {
        setLoading(false);
        alert(t("something-went-wrong-mssg"));
        console.log("Err in link ext contact", err);
      }
    }
  };

  const handleInputChange = (e) => {
    if (e.target.name === "email") {
      setContact((prev) => ({
        ...prev,
        [e.target.name]: e.target.value?.toLowerCase()?.replace(/\s/g, "")
      }));
    } else {
      setContact((prev) => ({ ...prev, [e.target.name]: e.target.value }));
    }
  };

  if (notice) return <SignerNotice kind={notice} />;

  return (
    <div className="msign-page">
      {isLoading.isLoad ? (
        <LoaderWithMsg isLoading={isLoading} />
      ) : (
        <>
          <div className="msign-card">
            <p className="msign-brand">{PRODUCT_NAME}</p>
            {contactId ? (
              EnterOTP ? (
                <form onSubmit={VerifyOTP} noValidate>
                  <h1>{t("signer.code-title")}</h1>
                  <p id="code-help">{t("signer.code-help", { email })}</p>
                  {codeInfo && <p role="status">{codeInfo}</p>}
                  {codeError && (
                    <p id="code-error" role="alert" className="msign-error">
                      {codeError}
                    </p>
                  )}
                  <label htmlFor="signer-code">{t("signer.code-label")}</label>
                  <input
                    id="signer-code"
                    ref={codeInput}
                    type="tel"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    className="msign-code"
                    aria-describedby="code-help"
                    aria-invalid={Boolean(codeError)}
                    value={OTP}
                    onFocus={(e) => {
                      const input = e.currentTarget;
                      // after the on-screen keyboard has opened
                      setTimeout(
                        () => input.scrollIntoView({ block: "center" }),
                        300
                      );
                    }}
                    onChange={(e) =>
                      setOTP(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                  />
                  <button
                    type="submit"
                    className="op-btn op-btn-primary"
                    disabled={loading}
                  >
                    {loading ? t("loading") : t("verify")}
                  </button>
                  <button
                    type="button"
                    className="op-btn"
                    disabled={loading}
                    onClick={SendOtp}
                  >
                    {t("resend")}
                  </button>
                  <p>{t("signer.code-missing")}</p>
                </form>
              ) : (
                <div>
                  <h1>{t("signer.welcome")}</h1>
                  <p>{t("signer.welcome-text")}</p>
                  <p>
                    <strong>{email}</strong>
                  </p>
                  {codeError && (
                    <p role="alert" className="msign-error">
                      {codeError}
                    </p>
                  )}
                  <button
                    type="button"
                    className="op-btn op-btn-primary"
                    onClick={SendOtp}
                    disabled={loading}
                  >
                    {loading ? t("loading") : t("get-verification-code")}
                  </button>
                  <button
                    type="button"
                    className="msign-link"
                    onClick={() => setEnterOtp(true)}
                  >
                    {t("signer.have-code")}
                  </button>
                </div>
              )
            ) : (
              <div className="w-full md:w-[50%] text-base-content">
                <h1 className="text-2xl md:text-[30px]">{t("welcome")}</h1>
                <legend className="text-[12px] text-[#878787] mt-2">
                  {t("provide-your-details")}
                </legend>
                <form
                  className="p-[20px] pt-[15px] outline outline-1 outline-slate-300/50 my-2 op-card shadow-md"
                  onSubmit={handleUserData}
                >
                  <div className="mb-2">
                    <label
                      htmlFor="name"
                      className="block text-xs font-semibold"
                    >
                      {t("name")}
                      <span className="text-[red] text-[13px]"> *</span>
                    </label>
                    <input
                      type="text"
                      name="name"
                      value={contact.name}
                      onChange={handleInputChange}
                      className="op-input op-input-bordered op-input-sm focus:outline-none hover:border-base-content w-full text-xs"
                      disabled={loading}
                      onInvalid={(e) =>
                        e.target.setCustomValidity(t("input-required"))
                      }
                      onInput={(e) => e.target.setCustomValidity("")}
                      placeholder={t("enter-name")}
                      required
                    />
                  </div>
                  <div className="mb-2">
                    <label
                      htmlFor="email"
                      className="block text-xs font-semibold"
                    >
                      {t("email")}
                      <span className="text-[red] text-[13px]"> *</span>
                    </label>
                    <input
                      type="email"
                      name="email"
                      value={contact.email}
                      onChange={handleInputChange}
                      className="op-input op-input-bordered op-input-sm focus:outline-none hover:border-base-content w-full text-xs"
                      placeholder={t("enter-email")}
                      required
                      disabled
                    />
                  </div>
                  {isOptionalDetails && (
                    <>
                      <div className="mb-2">
                        <label
                          htmlFor="phone"
                          className="block text-xs font-semibold"
                        >
                          {t("phone")}
                        </label>
                        <input
                          type="text"
                          name="phone"
                          value={contact.phone}
                          onChange={handleInputChange}
                          className="op-input op-input-bordered op-input-sm focus:outline-none hover:border-base-content w-full text-xs"
                          disabled={loading}
                          placeholder={t("phone-optional")}
                        />
                      </div>
                      <div className="mb-2">
                        <label
                          htmlFor="company"
                          className="block text-xs font-semibold"
                        >
                          {t("company")}
                        </label>
                        <input
                          type="text"
                          id="company"
                          name="company"
                          value={contact.company}
                          onChange={handleInputChange}
                          className="op-input op-input-bordered op-input-sm focus:outline-none hover:border-base-content w-full text-xs"
                          disabled={loading}
                          placeholder={t("phone-optional")}
                        />
                      </div>
                      <div className="mb-2">
                        <label
                          htmlFor="jobTitle"
                          className="block text-xs font-semibold"
                        >
                          {t("job-title")}
                        </label>
                        <input
                          type="text"
                          id="jobTitle"
                          name="jobTitle"
                          value={contact.jobTitle}
                          onChange={handleInputChange}
                          className="op-input op-input-bordered op-input-sm focus:outline-none hover:border-base-content w-full text-xs"
                          disabled={loading}
                          placeholder={t("phone-optional")}
                        />
                      </div>
                    </>
                  )}
                  <button
                    onClick={(e) => {
                      e.preventDefault();
                      setIsOptionalDetails(!isOptionalDetails);
                    }}
                    className="text-base-content/60 no-underline hover:underline focus:outline-none max-w-fit text-xs"
                  >
                    {isOptionalDetails
                      ? t("hide-optional-details")
                      : t("optional-details")}
                  </button>
                  <div className="mt-2 flex justify-start">
                    <button
                      type="submit"
                      className="op-btn op-btn-primary"
                      disabled={loading}
                    >
                      {loading ? t("loading") : t("next")}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
          <SelectLanguage />
        </>
      )}
    </div>
  );
}

export default GuestLogin;
