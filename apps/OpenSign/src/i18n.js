import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import Backend from "i18next-http-backend";
import LanguageDetector from "i18next-browser-languagedetector";

// Fork addition: the operator can fix the language the pages open in with
// REACT_APP_DEFAULT_LANGUAGE (read at run time from env.js). The browser's
// language is then ignored; only a choice made in the language selector wins.
// Without it the upstream detection is unchanged.
const LANGUAGES = ["en", "es", "fr", "it", "de", "hi", "kr"];
export const LANGUAGE_CHOICE_KEY = "msign.language";
const configuredLanguage = (() => {
  const value = (window?.RUNTIME_ENV?.REACT_APP_DEFAULT_LANGUAGE || "")
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return LANGUAGES.includes(value) ? value : "";
})();
const chosenLanguage = () => {
  try {
    const value = localStorage.getItem(LANGUAGE_CHOICE_KEY) || "";
    return LANGUAGES.includes(value) ? value : "";
  } catch {
    return "";
  }
};
export const rememberLanguage = (value) => {
  if (!configuredLanguage) return;
  try {
    localStorage.setItem(LANGUAGE_CHOICE_KEY, value);
  } catch {
    // storage is full or blocked: the choice lasts until the page is left
  }
};
i18n.on("languageChanged", (value) => {
  document.documentElement.lang = value === "es" ? "es-MX" : value;
});

i18n
  .use(Backend)
  .use(LanguageDetector) // Use LanguageDetector directly without creating an instance
  .use(initReactI18next)
  .init({
    backend: {
      loadPath: "/locales/{{lng}}/{{ns}}.json"
    },
    ...(configuredLanguage
      ? { lng: chosenLanguage() || configuredLanguage }
      : {}),
    fallbackLng: "en", // Fallback to English if no other language is detected
    detection: {
      // Specifies the default language to fall back to if the detected language is not available.
      order: ["localStorage", "navigator"],
      // Defines where the detected language should be cached.
      caches: ["localStorage"]
    },
    ns: ["translation"], // default namespace
    defaultNS: "translation", // default namespace
    //Enables debug mode, which outputs detailed logs to the console about the translation process.
    debug: false,
    interpolation: {
      escapeValue: false // Not needed for react as it escapes by default
    },
    whitelist: LANGUAGES // List of allowed languages
  });

export default i18n;
