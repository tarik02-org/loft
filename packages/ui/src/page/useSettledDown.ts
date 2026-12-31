import { useEffect, useState } from "react";

/** Not with each letter that is typed. */
const PAUSE_MILLISECONDS = 120;

/**
 * The words of a search once somebody pauses, for what the server is asked. Whoever counts how often they are asked wants
 * a longer `pause`.
 */
export function useSettledDown(words: string, pause = PAUSE_MILLISECONDS): string {
  const [settled, setSettled] = useState(words);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSettled(words);
    }, pause);
    return () => {
      window.clearTimeout(timer);
    };
  }, [words, pause]);
  return settled;
}
