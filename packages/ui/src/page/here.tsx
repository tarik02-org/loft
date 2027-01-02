import { Activity, createContext, use } from "react";
import type { ReactNode } from "react";

/**
 * Whether a person sees what something is in, or is about to. What they have just left stays made and goes on behind what
 * is shown: it draws what comes, and leaves the keys, the address, the focus and all else of the page to that.
 */
export const HereContext = createContext(true);

export const useIsHere = (): boolean => use(HereContext);

/** Whether the tab that something is in is not behind another one. What is in none always is in front. */
export const InFrontContext = createContext(true);

/**
 * Whether they see it already. What is only made ready behind what is shown, for who may be about to go there, draws and
 * asks for all it needs, but takes no focus and no keys, and nothing in it counts as seen: they may not go there.
 */
export const SeenContext = createContext(true);

export const useIsSeen = (): boolean => use(SeenContext);

/** For what must not go on behind what is shown, such as a menu that is open: it is hidden then, and has no effects. */
export const WhileHere = ({ children }: { readonly children: ReactNode }) => (
  <Activity mode={useIsHere() ? "visible" : "hidden"}>{children}</Activity>
);
