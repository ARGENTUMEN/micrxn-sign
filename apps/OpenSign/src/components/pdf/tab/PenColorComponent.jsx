import { useMemo } from "react";
import { useTranslation } from "react-i18next";

const ALLOWED_COLORS = ["blue", "red", "black"];

function PenColorComponent({
  providedColors,
  penColor,
  convertToImg,
  fontSelect,
  typedSignature,
  setPenColor,
  hideLabel = false,
  penSize
}) {
  const { t } = useTranslation();

  const pensList = useMemo(() => {
    const allowed = new Set(ALLOWED_COLORS);
    const filtered = Array.isArray(providedColors)
      ? providedColors
          .map((c) => String(c).toLowerCase())
          .filter((c) => allowed.has(c))
      : [];

    // remove duplicates while preserving order
    return filtered.length ? [...new Set(filtered)] : ALLOWED_COLORS;
  }, [providedColors]);

  const PEN_SIZE = penSize === "sm" ? "text-[14px]" : "text-[16px]";
  return (
    <div
      className={`flex flex-row items-center m-[5px] ${penSize === "sm" ? "gap-2" : "gap-3"}`}
    >
      {!hideLabel && <span className="text-base-content">{t("options")}</span>}
      {pensList.map((color) => {
        const selected = penColor === color;
        return (
          <button
            key={color}
            type="button"
            aria-label={t(`signer.pen-${color}`)}
            aria-pressed={selected}
            onClick={() => {
              setPenColor?.(color);
              convertToImg && convertToImg?.(fontSelect, typedSignature, color);
            }}
            className={`msign-pen ${PEN_SIZE}`}
          >
            <span
              className="block w-5 h-5 rounded-full"
              style={{ background: color }}
            ></span>
          </button>
        );
      })}
    </div>
  );
}
export default PenColorComponent;
