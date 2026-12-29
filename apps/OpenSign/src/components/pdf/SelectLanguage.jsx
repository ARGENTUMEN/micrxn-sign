import i18next from "i18next";
import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { rememberLanguage } from "../../i18n";

function SelectLanguage(props) {
  const { t, i18n } = useTranslation();
  const languages = [
    { value: "en", text: "English" }, //english
    { value: "es", text: "Español" }, //spanish
    { value: "fr", text: "Français" }, //french
    { value: "it", text: "Italiano" }, //italian
    { value: "de", text: "Deutsch" }, //german
    { value: "hi", text: "हिन्दी" }, //hindi
    { value: "kr", text: "한국어" } //korean
  ];
  const current = i18next.language || "en";
  // "es-MX" selects "es": the option exists only for the base language
  const defaultLanguage = languages.some((x) => x.value === current)
    ? current
    : current.split("-")[0];
  const [lang, setLang] = useState(defaultLanguage);
  // This function put query that helps to change the language
  const handleChangeLang = (e) => {
    setLang(e.target.value);
    i18n.changeLanguage(e.target.value);
    rememberLanguage(e.target.value);
    props?.updateExtUser && props.updateExtUser({ language: e.target.value });
  };
  return (
    <div
      className={`${
        !props.isProfile && " mt-[9px] pb-2 md:pb-0 "
      } flex w-full justify-center items-center text-base-content`}
    >
      <select
        aria-label={t("signer.language")}
        value={lang}
        onChange={handleChangeLang}
        className={`${
          !props.isProfile ? " md:w-[15%] w-[50%]" : "w-full"
        } op-select op-select-bordered op-select-sm `}
      >
                {languages.map((item) => {
          return (
            <option key={item.value} value={item.value}>
              {item.text}
            </option>
          );
        })}
      </select>
    </div>
  );
}

export default SelectLanguage;
