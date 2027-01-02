import { createContext, useContext, useLayoutEffect } from "react";
import type { RefObject } from "react";

import type { Media } from "#/media/Media.tsx";

interface Group {
  /** Has it be one of them, for as long as it is drawn. */
  readonly join: (element: HTMLElement, media: Media) => () => void;
  readonly show: (pressed: Media) => void;
}
/** None where nothing holds them together. */
export const GroupContext = createContext<Group | undefined>(undefined);

/** Has what is drawn be one of its group. What it answers opens that in the viewer. */
export function useMedia(element: RefObject<HTMLElement | null>, media: Media): () => void {
  const group = useContext(GroupContext);
  const join = group?.join;
  useLayoutEffect(
    // Of some it is only known once they are there where they are from.
    () => (element.current === null || media.url === "" ? undefined : join?.(element.current, media)),
    [element, join, media],
  );
  return () => {
    group?.show(media);
  };
}
