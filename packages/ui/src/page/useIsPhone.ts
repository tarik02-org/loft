import { useMediaQuery } from "@base-ui/react/unstable-use-media-query";

/**
 * A window with no room for anything beside a page, on whatever device: one screen at a time, each with a way back. A
 * phone that is held sideways is wide enough, but has room for nothing above that. It is what is not `md` in our classes:
 * `theme.css` and the media queries of other styles say the same.
 */
const SIDEWAYS = "(pointer: coarse) and (height < 30rem)";
const NARROW = "(width < 48rem)";
/** What is not `sm`: a dialog has all of the window there, and one column. */
const TIGHT = "(width < 40rem)";

const useMatches = (query: string): boolean => useMediaQuery(query, { noSsr: true });
const matches = (query: string): boolean => window.matchMedia(query).matches;

export function useIsPhone(): boolean {
  const isNarrow = useMatches(NARROW);
  const isSideways = useIsSideways();
  return isNarrow || isSideways;
}
export function useIsOneColumn(): boolean {
  const isTight = useMatches(TIGHT);
  const isSideways = useIsSideways();
  return isTight || isSideways;
}
/** A phone that is held so: a keyboard leaves it a few lines. */
export const useIsSideways = (): boolean => useMatches(SIDEWAYS);
export const isPhoneNow = (): boolean => matches(NARROW) || matches(SIDEWAYS);

/** Whether a field that gets the focus brings a keyboard over half of the page. Nobody wants that who only came to read. */
export const bringsKeyboard = (): boolean => isPhoneNow() && matches("(pointer: coarse)");
