import { useRef } from "react";

/** What is drawn of each thing in a list, by its ID, for who looks where they are or leads the focus there. */
export function useDrawn() {
  const drawn = useRef(new Map<string, HTMLElement>());
  return {
    drawn,
    /** For the `ref` of each. */
    setDrawn: (id: string, element: HTMLElement | null) => {
      if (element === null) {
        drawn.current.delete(id);
      } else {
        drawn.current.set(id, element);
      }
    },
  };
}
export type SetDrawn = ReturnType<typeof useDrawn>["setDrawn"];
