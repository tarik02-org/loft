import { useProjects } from "@loft/client/queries/lists";
import type { Project } from "@loft/domain/Project";
import { CommandsContext } from "@loft/plugin/host/clientContexts";
import { HereContext, SeenContext } from "@loft/ui/here";
import { later } from "@loft/ui/later";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import { Activity, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";

import { DockOutline } from "#/components/dock/DockOutline.tsx";
import { docks } from "#/dock/docks.ts";
import type { DockAddress } from "#/dock/docks.ts";
import { host } from "#/host/here.ts";
import { isDrawn, onceDrawn } from "#/start/drawn.ts";

/** All that a conversation needs, and the start page does not. */
const loadDock = () => import("#/components/dock/Dock.tsx").then((part) => part.Dock);
const Dock = later(loadDock);
/** For who is certain to need it already, before anything is drawn. */
export const bringDock = (): void => {
  void loadDock().catch(() => undefined);
};

/** The projects that are open or were lately. They lie over the page, which has nothing of its own then. */
export function Docks() {
  const { made, shown, coming, awake } = useStore(docks.store);
  const projects = useProjects();
  useLayoutEffect(() => docks.follow(), []);
  useEffect(() => {
    const known = new Set(projects.map(({ id }) => id));
    docks.keepOnly((id) => known.has(id));
  }, [projects]);
  return made.map((address) => {
    const project = projects.find(({ id }) => id === address.projectId);
    return (
      project !== undefined && (
        <Kept
          key={project.id}
          project={project}
          address={address}
          isShown={project.id === shown}
          isComing={project.id === coming}
          isAwake={awake.includes(project.id)}
        />
      )
    );
  });
}

interface KeptProps {
  readonly project: Project;
  readonly address: DockAddress;
  readonly isShown: boolean;
  /** Whether it is drawn behind what is shown. */
  readonly isComing: boolean;
  /** Whether it goes on behind what is shown, for who comes back to it soon. */
  readonly isAwake: boolean;
}

/** Keys and the list of commands are for the project that somebody sees, and not for one behind it. */
function useOwnCommands(projectId: Project["id"]) {
  const commands = useContext(CommandsContext);
  return useMemo(
    () =>
      commands && {
        ...commands,
        offer: (...[id, offer]: Parameters<typeof commands.offer>) =>
          commands.offer(id, () => (docks.isShown(projectId) ? offer() : undefined)),
      },
    [commands, projectId],
  );
}

/** Asleep it has no effects: it asks for nothing, hears of nothing and draws nothing. */
function Kept({ project, address: { threadId, draft, file, terminal }, isShown, isComing, isAwake }: KeptProps) {
  const isPhone = useIsPhone();
  const place = useRef<HTMLDivElement>(null);
  const [isThere, setIsThere] = useState(false);
  const isHere = isShown || isComing;
  const commands = useOwnCommands(project.id);
  useLayoutEffect(() => {
    const element = place.current;
    if (!isHere || isThere || element === null) {
      return undefined;
    }
    return onceDrawn(
      () => isDrawn(element),
      () => {
        setIsThere(true);
        docks.tellDrawn(project.id);
      },
      element,
    );
  }, [isHere, isThere, project.id]);
  return (
    <Activity mode={isHere || isAwake ? "visible" : "hidden"}>
      <div
        ref={place}
        data-dock=""
        // What is only awake is drawn in no way, and nobody gets into it with a key.
        style={isHere || !host.canSkipHidden ? undefined : { contentVisibility: "hidden" }}
        className={cn(
          "absolute flex",
          isPhone ? "inset-x-0 top-(--safe-top) bottom-(--safe-bottom)" : "inset-0",
          // Below what is shown, so nothing in it is pressed. By `inert` or `pointer-events`, which all in it inherits,
          // the styles of all of it would be worked out again as it is shown.
          !isShown && "-z-1 opacity-0",
          !isHere && (host.canSkipHidden ? "not-supports-[content-visibility:hidden]:invisible" : "invisible"),
          // It was waited for already, so its outline comes at once.
          !isThere && "[--wait-shown:none]",
        )}
      >
        <HereContext value={isHere}>
          <SeenContext value={isShown}>
            <CommandsContext value={commands}>
              <Suspense fallback={<DockOutline />}>
                <Dock project={project} threadId={threadId} draft={draft} file={file} terminal={terminal} />
              </Suspense>
            </CommandsContext>
          </SeenContext>
        </HereContext>
      </div>
    </Activity>
  );
}
