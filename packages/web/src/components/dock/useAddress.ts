import { useOpenShell } from "@loft/client/queries/terminals";
import { knownNow } from "@loft/client/queries/together";
import type { EnvironmentId } from "@loft/domain/Environment";
import { parseFileId } from "@loft/domain/FilePlace";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import * as UrlPath from "@loft/utils/UrlPath";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { IDockviewPanel } from "dockview-react";
import * as Equal from "effect/Equal";
import { useEffect, useEffectEvent, useRef } from "react";

import { useIsHere } from "@loft/ui/here";
import { isPhoneNow } from "@loft/ui/useIsPhone";
import { askTabs, cameByHistory, goOn } from "#/components/frame/steps.ts";
import { stepsWithin } from "#/components/phone/wayBack.ts";
import { bringBack, canBeShown, frontOf, isOther, isStep } from "#/dock/front.ts";
import type { Shown } from "#/dock/front.ts";
import { showAgain, showDraft, showFileOrFolder, showTerminal, showThread, threadTabId } from "#/dock/opening.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { decodeDraftTab, decodeThreadTab } from "@loft/client/tabs/tabParams";
import { onDockChange } from "#/dock/useDock.ts";
import { useDockEvent } from "#/dock/useDockEvent.ts";
import { wantedThread } from "#/dock/wanted.ts";

/** What the address asks a dock for. */
export interface Addressed {
  readonly project: Project.Project;
  /** The thread the address names. */
  readonly threadId: Thread.ThreadId | undefined;
  /** Whether the address asks for a new thread, or which one that was begun. */
  readonly draft: boolean | string;
  /** The file it asks for, as `fileId` writes it after the project. */
  readonly file: string | undefined;
  /** An environment to open a terminal tab for in this project. */
  readonly terminal?: EnvironmentId | undefined;
}

/** Shows what the address names, and names in the address what is shown. */
export function useAddress(dock: Arrangement | undefined, { project, threadId, draft, file, terminal }: Addressed) {
  const navigate = useNavigate();
  const router = useRouter();
  const isHere = useIsHere();
  const { history } = router;
  const projectId = project.id;
  /** The thread that the address names only because its tab came to the front. */
  const followed = useRef<Thread.ThreadId>(undefined);
  /**
   * Whether somebody has gone elsewhere, and this is only drawn until that is there. A tab that comes to the front by
   * then, as those that were saved have just come, must not take them back.
   */
  const isLeft = (): boolean => {
    const { pathname, search } = history.location;
    const query = new URLSearchParams(search);
    if (
      query.has("projectSettings") ||
      (pathname === UrlPath.make`/projects/${projectId}` && (query.get("view") === "settings" || query.has("row")))
    ) {
      return true;
    }
    const named = knownNow().threads.find(({ id }) => pathname === UrlPath.make`/threads/${id}`);
    return named === undefined
      ? // One that this device does not know may only have begun in a tab here.
        pathname !== UrlPath.make`/projects/${projectId}` &&
          dock?.api.panels.some(
            ({ api: { component }, params }) =>
              component === "thread" && pathname === UrlPath.make`/threads/${decodeThreadTab(params).threadId}`,
          ) !== true
      : named.projectId !== projectId;
  };
  /** Whether the page of the address is still made ready. Until it is there, nothing in front says where somebody is. */
  const isGoing = () => {
    const { resolvedLocation } = router.state;
    return resolvedLocation !== undefined && resolvedLocation.pathname !== history.location.pathname;
  };
  useEffect(() => {
    if (dock === undefined || !isHere) {
      return;
    }
    if (threadId !== undefined) {
      // Who goes back is to be where they were.
      if (followed.current !== threadId && !cameByHistory()) {
        wantedThread.want(threadId, {});
      }
      followed.current = undefined;
      showThread(dock, threadId);
    }
    if (draft !== false) {
      showDraft(dock, draft === true ? undefined : draft);
    }
  }, [dock, threadId, draft, isHere]);
  const nameProject = useEffectEvent(() => {
    if (!isLeft()) {
      void navigate({ to: "/projects/$projectId", params: { projectId }, search: {}, replace: true });
    }
  });
  useEffect(() => {
    const address = file === undefined ? undefined : parseFileId(`${projectId}/${file}`);
    if (dock !== undefined && isHere && address !== undefined) {
      showFileOrFolder(dock, projectId, address);
      // Once: the same link may be opened again.
      nameProject();
    }
  }, [dock, projectId, file, isHere]);
  const openShell = useOpenShell(projectId);
  const openingTerminal = useRef<EnvironmentId>(undefined);
  const openTerminalIn = useEffectEvent((arrangement: Arrangement, environmentId: EnvironmentId) => {
    openShell.mutate(
      { environmentId },
      {
        failed: "Couldn't open the terminal",
        onSuccess: (opened) => {
          showTerminal(arrangement, opened);
        },
      },
    );
  });
  useEffect(() => {
    if (terminal === undefined) {
      openingTerminal.current = undefined;
      return;
    }
    if (dock !== undefined && isHere && openingTerminal.current !== terminal) {
      openingTerminal.current = terminal;
      // Once: the same link may be opened again.
      nameProject();
      openTerminalIn(dock, terminal);
    }
  }, [dock, projectId, terminal, isHere]);
  /** The tab that a place in the history is of, where it is of this project; nothing where it does not say. */
  const tabAt = ({ pathname, state }: Pick<typeof history.location, "pathname" | "state">): string | undefined => {
    const named = knownNow().threads.find(({ id }) => pathname === UrlPath.make`/threads/${id}`);
    return named === undefined
      ? pathname === UrlPath.make`/projects/${projectId}`
        ? state.tab
        : undefined
      : named.projectId === projectId
        ? threadTabId(named.id)
        : undefined;
  };
  /** Shows what was in front there, and the person is where they were. */
  const goBackTo = (arrangement: Arrangement) => {
    const { front = [], tab } = history.location.state;
    const id = tabAt(history.location);
    if (id === undefined) {
      return;
    }
    const last = front.find((shown) => shown.id === id);
    if (tab !== undefined && (last === undefined || !canBeShown(arrangement, last))) {
      goOn();
      return;
    }
    bringBack(
      arrangement,
      front.filter((shown) => shown !== last),
    );
    if (last !== undefined) {
      showAgain(arrangement, last);
    }
  };
  /**
   * Shows the thread that somebody comes to where the page was last drawn by the same address: they opened a tab from it and
   * go back at once, so for what is drawn nothing has changed.
   */
  const comeBack = useEffectEvent((arrangement: Arrangement) => {
    if (
      threadId !== undefined &&
      history.location.pathname === UrlPath.make`/threads/${threadId}` &&
      arrangement.api.activePanel?.id !== threadTabId(threadId)
    ) {
      wantedThread.want(threadId, {});
      showThread(arrangement, threadId);
    }
  });
  /** Goes with the history. What is drawn by the address misses one that was there for a moment only. */
  const follow = useEffectEvent((arrangement: Arrangement) => {
    const { pathname, state } = history.location;
    if (!isPhoneNow()) {
      if (cameByHistory()) {
        goBackTo(arrangement);
      }
      return;
    }
    if (state.tab === undefined) {
      const shown = arrangement.api.panels.find(
        ({ api: { component }, params }) =>
          component === "thread" && pathname === UrlPath.make`/threads/${decodeThreadTab(params).threadId}`,
      );
      shown?.api.setActive();
      return;
    }
    if (pathname !== UrlPath.make`/projects/${projectId}`) {
      return;
    }
    const panel = arrangement.api.getPanel(state.tab);
    if (panel !== undefined) {
      panel.api.setActive();
    } else {
      // It was closed since. Whoever else listens hears of this page first.
      window.setTimeout(() => {
        history.back();
      });
    }
  });
  useEffect(() => {
    if (dock === undefined || !isHere) {
      return undefined;
    }
    follow(dock);
    return history.subscribe(({ action: { type } }) => {
      if (type === "PUSH") {
        comeBack(dock);
      } else if (type !== "REPLACE") {
        follow(dock);
      }
    });
  }, [dock, history, isHere]);
  /** The tabs there were as the address was last named. */
  const known = useRef<ReadonlySet<string>>(new Set());
  /** Names in the address what is in front, in a wide window. It is a step of the history if it covers what was. */
  const name = useEffectEvent((arrangement: Arrangement) => {
    if (isPhoneNow() || isGoing() || isLeft()) {
      return;
    }
    const { pathname, state, href } = history.location;
    const front = frontOf(arrangement);
    const panel = arrangement.api.activePanel;
    const isNew = state.front !== undefined && isStep(arrangement, state.front, known.current);
    known.current = new Set(arrangement.api.panels.map(({ id }) => id));
    const component = panel?.api.component;
    if (panel !== undefined && component === "thread") {
      // What else the address says, such as who has just signed in, is for the thread that it names already. That is asked
      // of the address itself: what was drawn by it may be a moment behind.
      const { threadId: shown } = decodeThreadTab(panel.params);
      if (pathname !== UrlPath.make`/threads/${shown}`) {
        followed.current = shown;
        void navigate({
          to: "/threads/$threadId",
          params: { threadId: shown },
          state: { front },
          replace: !isNew,
        });
        return;
      }
    } else {
      const shown = component === "draft" ? decodeDraftTab(panel?.params).draftId : undefined;
      const tab = component === "draft" ? undefined : panel?.id;
      const isNamed =
        pathname === UrlPath.make`/projects/${projectId}` &&
        state.tab === tab &&
        new URLSearchParams(history.location.search).get("draft") === (shown ?? null);
      if (!isNamed) {
        void navigate({
          to: "/projects/$projectId",
          params: { projectId },
          search: shown === undefined ? {} : { draft: shown },
          state: tab === undefined ? { front } : { front, tab },
          replace: !isNew,
        });
        return;
      }
    }
    if (!Equal.equals(state.front, front)) {
      history.replace(href, { ...state, front });
    }
  });
  /** Whether anything else would be seen at a place of the history, where it is of this project. */
  const isWorthIt = useEffectEvent((arrangement: Arrangement, place: Parameters<typeof tabAt>[0]) => {
    const id = tabAt(place);
    const { front = [], tab } = place.state;
    const last: Shown | undefined = front.find((shown) => shown.id === id);
    return id === undefined
      ? undefined
      : isOther(arrangement, id, front) && (tab === undefined || (last !== undefined && canBeShown(arrangement, last)));
  });
  useEffect(() => {
    if (dock === undefined || !isHere) {
      return undefined;
    }
    let timer: number | undefined;
    // One press may bring several to the front, one after the other. The last one counts.
    const nameSoon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        name(dock);
      });
    };
    nameSoon();
    const unfollow = onDockChange(dock)(nameSoon);
    const active = dock.api.onDidActivePanelChange(nameSoon);
    // A link to where somebody is already leaves an entry that says nothing of what is in front.
    const unsubscribe = history.subscribe(nameSoon);
    const forget = router.subscribe("onResolved", nameSoon);
    const stopAsking = askTabs((place) => isWorthIt(dock, place));
    return () => {
      window.clearTimeout(timer);
      unfollow();
      active.dispose();
      unsubscribe();
      forget();
      stopAsking();
    };
  }, [dock, history, router, isHere]);
  /** On a phone what covers the conversation is a page of its own to go back from. Answers whether that is all. */
  const goOnPhone = ({ id, api: { component }, params }: IDockviewPanel): boolean => {
    const isConversation = component === "thread" || component === "draft";
    const steps =
      component === "draft"
        ? undefined
        : stepsWithin(
            component === "thread" ? { path: UrlPath.make`/threads/${decodeThreadTab(params).threadId}` } : { tab: id },
          );
    if (steps !== undefined && steps < 0) {
      history.go(steps);
    } else if (steps === undefined && !isConversation) {
      const covered = history.location.state.tab;
      void navigate({
        to: "/projects/$projectId",
        params: { projectId },
        search: {},
        state: { tab: id },
        replace: covered !== undefined && dock?.api.getPanel(covered) === undefined,
      });
    }
    return steps !== undefined || !isConversation;
  };
  useDockEvent(isHere ? dock?.api.onDidActivePanelChange : undefined, ({ panel }) => {
    if (!isPhoneNow() || isLeft() || (panel !== undefined && goOnPhone(panel))) {
      return;
    }
    if (panel?.api.component === "thread") {
      const shown = decodeThreadTab(panel.params).threadId;
      if (history.location.pathname !== UrlPath.make`/threads/${shown}`) {
        followed.current = shown;
        void navigate({ to: "/threads/$threadId", params: { threadId: shown }, replace: true });
      }
    } else {
      const shown = panel?.api.component === "draft" ? decodeDraftTab(panel.params).draftId : undefined;
      const search = shown === undefined ? {} : { draft: shown };
      void navigate({ to: "/projects/$projectId", params: { projectId }, search, replace: true });
    }
  });
}
