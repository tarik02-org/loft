import { NORMAL } from "@loft/domain/ThreadView";
import type { ThreadView, ViewKey } from "@loft/domain/ThreadView";
import { createContext, useContext } from "react";
import { createStore, useStore } from "zustand";
import type { StoreApi } from "zustand";

/** What a value of the view is about, that somebody has just changed or points at. */
interface Marks {
  /** The IDs of rows, and of what may be behind one. */
  readonly changed: ReadonlySet<string>;
  readonly pointed: ReadonlySet<string>;
  /** Why nothing is marked: there is none of it here, or it makes no difference as the rest of the view is. */
  readonly nothing: "none" | "same" | undefined;
  /** What a turn is shown as that is over: as if it still went on, and right after that as it is. */
  readonly moment: "during" | "over" | undefined;
}
export const NO_MARKS: Marks = { changed: new Set(), pointed: new Set(), nothing: undefined, moment: undefined };

/** How one conversation looks now. */
interface ViewHere extends Marks {
  /** The one that rows are made by. */
  readonly view: ThreadView;
  /** Changes a value, and shows all there is to change; nothing where that cannot be, as in a picture. */
  readonly change?: (<Key extends ViewKey>(key: Key, value: ThreadView[Key]) => void) | undefined;
  readonly openFields?: () => void;
  /** Has the rows go softly to where a change puts them. */
  readonly glides?: (change: () => void) => void;
}
export type ViewStore = StoreApi<ViewHere>;
/** In a store, and not in the context itself: of many rows only those are drawn anew that a change is about. */
export const makeViewStore = (view: ThreadView): ViewStore => createStore<ViewHere>(() => ({ ...NO_MARKS, view }));

export const ViewContext = createContext(makeViewStore(NORMAL));
export const useViewHere = <Of>(select: (here: ViewHere) => Of): Of => useStore(useContext(ViewContext), select);
/** How it looks while it is marked. */
export const MARKED =
  "rounded-md transition-[background-color] duration-300 data-[mark=changed]:bg-primary/16 data-[mark=changed]:duration-100 data-[mark=pointed]:bg-primary/8";
/** How something is marked that may be one of what a value is about. */
export const useMark = (isAmong: (ids: ReadonlySet<string>) => boolean): "changed" | "pointed" | undefined =>
  useViewHere(({ changed, pointed }) => (isAmong(changed) ? "changed" : isAmong(pointed) ? "pointed" : undefined));
