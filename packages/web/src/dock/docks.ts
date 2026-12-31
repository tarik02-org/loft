import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { isPhoneNow } from "@loft/ui/useIsPhone";
import { createStore } from "zustand";

// The projects that were open last stay made, with all that is written and scrolled in them. Beside the one that somebody
// is in, only those that they have just left go on, so that going back to them is a matter of showing them. One that is
// not made yet is drawn behind what is there until it can take its place.

/** What the address asks of a project. */
export interface DockAddress {
  readonly projectId: ProjectId;
  /** The thread the address names. */
  readonly threadId: ThreadId | undefined;
  /** Whether the address asks for a new thread, or which one that was begun. */
  readonly draft: boolean | string;
  /** The file it asks for, as `fileId` writes it after the project. */
  readonly file: string | undefined;
  /** An environment to open a terminal tab for in this project. */
  readonly terminal?: EnvironmentId | undefined;
}

/** So many projects stay made, with the one that is shown. */
const MOST = { wide: 8, phone: 3 };
/** And so many go on beside it, for this long after they were left. */
const MOST_AWAKE = { wide: 3, phone: 1 };
const AWAKE_FOR = 5 * 60_000;
/** One more than that sleeps only once nobody has gone anywhere for so long: who opens another one would wait for it. */
const RESTED_AFTER = 1000;

interface Docks {
  /** In the order in which they were made: what is moved in the page loses where it was scrolled to. */
  readonly made: ReadonlyArray<DockAddress>;
  readonly shown: ProjectId | undefined;
  /** The one that is drawn behind what is shown. */
  readonly coming: ProjectId | undefined;
  /** Those that were left a moment ago, and go on behind what is shown; the last one first. */
  readonly awake: ReadonlyArray<ProjectId>;
}

const store = createStore<Docks>(() => ({ made: [], shown: undefined, coming: undefined, awake: [] }));
/** The last one first. */
let recent: ReadonlyArray<ProjectId> = [];
const drawn = new Set<ProjectId>();
let isFollowed = false;
let tellComing: (() => void) | undefined;
/** Where somebody goes, from when they have said so until they are there. */
let going: ProjectId | undefined;

const withAddress = (made: ReadonlyArray<DockAddress>, address: DockAddress) =>
  made.some(({ projectId }) => projectId === address.projectId)
    ? made.map((one) => (one.projectId === address.projectId ? address : one))
    : [...made, address];

const falling = new Map<ProjectId, number>();
const letSleep = (projectId: ProjectId) => {
  window.clearTimeout(falling.get(projectId));
  falling.delete(projectId);
  store.setState(({ awake }) => (awake.includes(projectId) ? { awake: awake.filter((id) => id !== projectId) } : {}));
};
const sleepsIn = (projectId: ProjectId, milliseconds: number) => {
  window.clearTimeout(falling.get(projectId));
  falling.set(
    projectId,
    window.setTimeout(() => {
      letSleep(projectId);
    }, milliseconds),
  );
};
/** Has the one that was shown go on for a while. */
function keepAwake(left: ProjectId): void {
  const others = store.getState().awake.filter((id) => id !== left);
  for (const id of others.slice((isPhoneNow() ? MOST_AWAKE.phone : MOST_AWAKE.wide) - 1)) {
    sleepsIn(id, RESTED_AFTER);
  }
  sleepsIn(left, AWAKE_FOR);
  store.setState({ awake: [left, ...others] });
}

function keepOnly(isKept: (projectId: ProjectId) => boolean): void {
  const { made } = store.getState();
  const left = made.filter(({ projectId }) => isKept(projectId));
  if (left.length !== made.length) {
    recent = recent.filter(isKept);
    for (const { projectId } of made.filter((one) => !left.includes(one))) {
      drawn.delete(projectId);
      letSleep(projectId);
    }
    store.setState({ made: left });
  }
}

export const docks = {
  store,
  /** Has them drawn from now on, until what it answers is called. */
  follow: (): (() => void) => {
    isFollowed = true;
    return () => {
      isFollowed = false;
    };
  },
  isFollowed: (): boolean => isFollowed,
  isShown: (projectId: ProjectId): boolean => store.getState().shown === projectId,
  /**
   * Draws one behind what is shown, or wakes it there, while somebody presses what leads to it. What it answers leaves it
   * at that, unless they go there by then.
   */
  prepare: (address: DockAddress): (() => void) => {
    const { projectId } = address;
    if (!isFollowed || store.getState().shown === projectId) {
      return () => undefined;
    }
    going = undefined;
    store.setState(({ made }) => ({ made: withAddress(made, address), coming: projectId }));
    return () => {
      if (going !== projectId && store.getState().coming === projectId) {
        store.setState({ coming: undefined });
      }
    };
  },
  /** Draws one behind what is shown, and resolves once it can take the place of that. Nothing if it is there already. */
  comes: (address: DockAddress): Promise<void> | undefined => {
    const { projectId } = address;
    // Its address may be said anew at any time, which must not put off one that somebody is about to go to.
    if (store.getState().shown === projectId) {
      return undefined;
    }
    going = projectId;
    if (drawn.has(projectId)) {
      return undefined;
    }
    store.setState(({ made }) => ({ made: withAddress(made, address), coming: projectId }));
    return new Promise((resolve) => {
      tellComing = resolve;
    });
  },
  /** Says that all of it is there. */
  tellDrawn: (projectId: ProjectId): void => {
    drawn.add(projectId);
    if (store.getState().coming === projectId) {
      tellComing?.();
    }
  },
  show: (address: DockAddress): void => {
    const { projectId } = address;
    recent = [projectId, ...recent.filter((id) => id !== projectId)];
    going = going === projectId ? undefined : going;
    // Somebody may have gone on already, to one that is drawn behind this.
    const { shown, coming } = store.getState();
    const next = coming === projectId ? undefined : coming;
    // Before the other one is kept, which would push out a third.
    letSleep(projectId);
    if (shown !== undefined && shown !== projectId) {
      keepAwake(shown);
    }
    store.setState(({ made }) => ({ made: withAddress(made, address), shown: projectId, coming: next }));
    const last = new Set([...recent.slice(0, isPhoneNow() ? MOST.phone : MOST.wide), next]);
    keepOnly((id) => last.has(id));
  },
  /** Shows none, as on every other page. */
  hide: (): void => {
    const { shown } = store.getState();
    if (shown !== undefined) {
      keepAwake(shown);
    }
    store.setState({ shown: undefined, coming: undefined });
  },
  keepOnly,
};
