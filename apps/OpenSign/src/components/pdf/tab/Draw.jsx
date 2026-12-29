import { useEffect, useLayoutEffect } from "react";
import SignatureCanvas from "react-signature-canvas";
import { drawWidget } from "../../../constant/Utils";
import { useSelector } from "react-redux";

//this component is used for signature widget "Draw tab" and prefill user Draw widget
function Draw(props) {
  const { prefillImg } = useSelector((state) => state.widget);
  // Fork addition: the canvas keeps the size it opened with. Phones resize the
  // page when the address bar hides, the keyboard opens or the phone turns, and
  // the drawing was lost or shifted.
  useLayoutEffect(() => {
    const canvas = props?.canvasRef.current?.getCanvas?.();
    if (!canvas?.offsetWidth) return;
    canvas.style.width = `${canvas.offsetWidth}px`;
    canvas.style.height = `${canvas.offsetHeight}px`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    handleDrawResponse();
  }, [prefillImg]);

  //function is used to show draw widget response
  const handleDrawResponse = async () => {
    if (
      props?.currWidgetsDetails?.type === drawWidget &&
      props?.canvasRef.current
    ) {
      const getPrefillImg = prefillImg?.find(
        (x) => x.id === props?.currWidgetsDetails?.key
      );
      const base64 = getPrefillImg?.base64;
      props?.canvasRef.current.fromDataURL(base64);
    }
  };
  return (
    <div className="flex justify-center">
      <SignatureCanvas
        ref={props?.canvasRef}
        penColor={props?.penColor}
        clearOnResize={false}
        canvasProps={{
          className: `${
            props?.prefillCls
              ? "prefillCanvas"
              : props?.currWidgetsDetails?.type === "initials"
                ? "intialSignatureCanvas"
                : "signatureCanvas"
          } border-[1.3px] border-gray-300 rounded-[10px]`
        }}
        onEnd={() =>
          props?.handleSignatureChange(
            props?.canvasRef.current?.toDataURL(),
            props?.currWidgetsDetails
          )
        }
        dotSize={1}
      />
    </div>
  );
}

export default Draw;
