import { useSyncExternalStore } from "react";

const follow = (onChange: () => void) => {
  document.addEventListener("visibilitychange", onChange);
  return () => {
    document.removeEventListener("visibilitychange", onChange);
  };
};

/** Whether the page can be seen, and is not behind another one of the browser. */
export const usePageInSight = (): boolean => useSyncExternalStore(follow, () => document.visibilityState === "visible");
