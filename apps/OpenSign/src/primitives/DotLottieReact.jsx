import React, { useState, useEffect } from "react";
import { DotLottieReact } from "@lottiefiles/dotlottie-react";
import Loader from "./Loader";
import { useTranslation } from "react-i18next";

const LottieWithLoader = () => {
  const { t } = useTranslation();
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [animationSrc, setAnimationSrc] = useState(null);
  // Fork change: the animation is not downloaded from a third-party host.
  useEffect(() => {
    setHasError(false);
    setIsLoaded(false);
    setAnimationSrc(null);
  }, []);

  return (
    <div>
      {!isLoaded && !hasError && (
        <div className="w-[120px] h-[120px] mx-auto">
          <Loader />
        </div>
      )}
      {hasError && <div className="error">{t("failed-animation")}</div>}
      {isLoaded && animationSrc && (
        <DotLottieReact
          src={animationSrc}
          autoplay
          className="w-[120px] h-[120px] md:w-[200px] md:h-[200px] mx-auto"
        />
      )}
    </div>
  );
};

export default LottieWithLoader;
