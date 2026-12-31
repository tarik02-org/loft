import { useAllLists } from "#/queries/lists.ts";
import { onLeaving, useDraftStore, useViewStore } from "#/views/ownedViews.ts";
import type { ViewStore } from "@loft/plugin/client/view";
import { DraftsContext, LeavingContext, ViewsContext } from "@loft/plugin/host/clientContexts";
import type { Views } from "@loft/plugin/host/clientContexts";
import { Suspense, useContext, useMemo } from "react";
import type { ReactNode } from "react";

/** For the whole app: what the person has everywhere, and has begun. Nothing is drawn before it is known, or it would change at once. */
export function PersonViews({ fallback, children }: { readonly fallback: ReactNode; readonly children: ReactNode }) {
  const { store: person } = useViewStore(null);
  const drafts = useDraftStore();
  const views = useMemo(
    (): Views | undefined => (person === undefined ? undefined : { place: person, person, tab: "", path: [] }),
    [person],
  );
  return views === undefined ? (
    <>
      {fallback}
      <Suspense>
        <ListsAsked />
      </Suspense>
    </>
  ) : (
    <DraftsContext value={drafts}>
      <LeavingContext value={onLeaving}>
        <ViewsContext value={views}>{children}</ViewsContext>
      </LeavingContext>
    </DraftsContext>
  );
}

/** Has the app's lists asked for meanwhile, and not one after the other. */
function ListsAsked() {
  useAllLists();
  return null;
}

/** For what is in a project, but in none of its tabs. */
export function ProjectViews({ store, children }: { readonly store: ViewStore; readonly children: ReactNode }) {
  const outside = useContext(ViewsContext);
  const views = useMemo(
    (): Views | undefined => (outside === undefined ? undefined : { ...outside, place: store, tab: "", path: [] }),
    [outside, store],
  );
  return <ViewsContext value={views}>{children}</ViewsContext>;
}

/** For what is in a tab, by its ID in the layout. */
export function TabViews({ tab, children }: { readonly tab: string; readonly children: ReactNode }) {
  const outside = useContext(ViewsContext);
  const views = useMemo(
    (): Views | undefined => (outside === undefined ? undefined : { ...outside, tab, path: [] }),
    [outside, tab],
  );
  return <ViewsContext value={views}>{children}</ViewsContext>;
}
