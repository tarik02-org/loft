import { useEffect, useState } from "react";

/** For so long after it came to the front nothing is given away here: a page can have it come just as somebody presses. */
const STEADY_MILLISECONDS = 1000;

/** Whether the window has been in front for a moment. */
export function useSteady(): boolean {
  const [isSteady, setIsSteady] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    const begin = () => {
      window.clearTimeout(timer);
      setIsSteady(false);
      timer = window.setTimeout(() => {
        setIsSteady(true);
      }, STEADY_MILLISECONDS);
    };
    begin();
    window.addEventListener("focus", begin);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", begin);
    };
  }, []);
  return isSteady;
}
