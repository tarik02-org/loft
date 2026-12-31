import { useEffect, useState } from "react";

/** What is over sooner than this is not shown to go on: it would only flicker. */
const SOON_MILLISECONDS = 150;

/** Whether something goes on for long enough to be shown. */
export function useIsLong(isPending: boolean): boolean {
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    if (!isPending) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setIsLong(true);
    }, SOON_MILLISECONDS);
    return () => {
      window.clearTimeout(timer);
      setIsLong(false);
    };
  }, [isPending]);
  return isLong;
}
