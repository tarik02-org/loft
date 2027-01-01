import type { Project } from "@loft/domain/Project";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { Button } from "@loft/ui/button";
import { Spinner } from "@loft/ui/spinner";
import { Waiting } from "@loft/ui/Waiting";
import type { Reason } from "@loft/utils/Reason";
import { useFork } from "@loft/plugin/client/effects";
import * as Effect from "effect/Effect";
import { Suspense, lazy, useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { useStore } from "zustand";

import type { BrowserId, OfSession, TabRef } from "../Browser.ts";
import { browserAt, chooseAt } from "../client/addresses.ts";
import type { OfBrowser, OfOpening } from "../client/addresses.ts";
import { addressOfSession } from "../client/sessionLinks.ts";
import { PLUGIN } from "../mention.ts";
import { saysMissing, saysSuspended, toldOf } from "../client/told.ts";
import { Centered, NotKnown } from "./ChooseTab.tsx";
import {
  isApertureOnPhone,
  useAperture,
  useAskedPages,
  useAttach,
  useBrowsers,
  usePagesOf,
  useResume,
  useServers,
} from "./aperture.ts";
import { ASKING } from "./seats.ts";

// Aperture's workbench is large, and most conversations have no browser.
const Workbench = lazy(() => import("./Workbench.tsx"));

/** Whether somebody sees it now. */
function useSeen(shown: boolean): boolean {
  const isVisible = useSyncExternalStore(
    (onChange) => {
      document.addEventListener("visibilitychange", onChange);
      return () => {
        document.removeEventListener("visibilitychange", onChange);
      };
    },
    () => document.visibilityState === "visible",
  );
  return shown && isVisible;
}

interface BrowserTabProps {
  readonly of: OfBrowser;
  readonly shown: boolean;
  readonly active: boolean;
  readonly become: (address: TabAddress) => void;
}

/** One tab of a browser. */
export function BrowserTab({ of: { id, tab }, become, ...rest }: BrowserTabProps) {
  const { browsers, isKnown, isFetching, error } = useBrowsers();
  const tabs = usePagesOf(id);
  const { isOff } = useTurnedOff(PLUGIN);
  const browser = browsers.find((one) => one.id === id);
  const { error: tabsError } = useAskedPages(browser === undefined ? [] : [browser.projectId]);
  const choose = () => {
    become(chooseAt);
  };
  // One that is new is on its way.
  if (!isKnown || tabs === undefined || (browser === undefined && isFetching)) {
    return <NotKnown error={error ?? tabsError} />;
  }
  if (browser === undefined) {
    return <Closed onChoose={choose}>This browser no longer exists.</Closed>;
  }
  if (isOff(browser.serverId)) {
    return <Closed onChoose={choose}>Its Aperture server is turned off.</Closed>;
  }
  if (tab === undefined) {
    return <LastTab id={id} shown={rest.shown} onChoose={choose} become={become} />;
  }
  if (tabs.find((one) => one.tab === tab)?.isOpen === false) {
    return <Closed onChoose={choose}>This tab was closed.</Closed>;
  }
  return <Watched id={id} tab={tab} onChoose={choose} {...rest} />;
}

const Closed = ({ children, onChoose }: { readonly children: ReactNode; readonly onChoose: () => void }) => (
  <Centered>
    <p>{children}</p>
    <Button size="sm" variant="outline" onClick={onChoose}>
      Open another
    </Button>
  </Centered>
);

const Opening = () => <Waiting className="size-full">Opening the browser…</Waiting>;

interface WatchedProps extends TabRef, Pick<BrowserTabProps, "shown" | "active"> {
  readonly onChoose: () => void;
}

/** Has a connection for as long as somebody sees it. */
function Watched({ id, tab, shown, active, onChoose }: WatchedProps) {
  const { client, seats } = useAperture();
  const { seats: all, states } = useStore(seats.store);
  const isSeen = useSeen(shown);
  useEffect(() => (isSeen ? seats.claim({ id, tab }) : undefined), [isSeen, seats, id, tab]);
  const isUsed = isSeen && active;
  useFork(
    // It counts also for who leaves before the server has answered.
    () =>
      isUsed
        ? Effect.uninterruptible(Effect.catchTag(client.keepTab({ id, tab }), "ServerAway", () => Effect.void))
        : undefined,
    [isUsed, client, id, tab],
  );

  const seat = all.find((one) => one.id === id && one.tab === tab);
  const state = (seat === undefined ? undefined : states.get(seat.key)) ?? ASKING;
  switch (state._tag) {
    case "Asking":
      return isSeen ? <Opening /> : null;
    case "Refused":
      return (
        <Refused id={id} why={state.why} isSuspended={state.isSuspended} onAgain={state.again} onChoose={onChoose} />
      );
    case "Open": {
      const { session, reconnect } = state;
      return session === null ? (
        <Centered>Waiting for a connection…</Centered>
      ) : (
        <Suspense fallback={<Opening />}>
          {isSeen && <Workbench key={tab} of={{ id, tab }} session={session} reconnect={reconnect} active={active} />}
        </Suspense>
      );
    }
  }
}

interface RefusedProps {
  readonly id: BrowserId | null;
  readonly why: string;
  readonly isSuspended: boolean;
  readonly onAgain: () => void;
  readonly onChoose: () => void;
}

function Refused({ id, why, isSuspended, onAgain, onChoose }: RefusedProps) {
  const resume = useResume();
  return (
    <Centered>
      <p role="status">{resume.error?.message ?? why}</p>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={resume.isPending}
          onClick={() => {
            if (isSuspended && id !== null) {
              resume.mutate({ id }, { failed: SHOWN_HERE, onSuccess: onAgain });
            } else {
              onAgain();
            }
          }}
        >
          {resume.isPending && <Spinner size="sm" />}
          {isSuspended ? "Resume" : "Try again"}
        </Button>
        <Button size="sm" variant="outline" onClick={onChoose}>
          Other browsers
        </Button>
      </div>
    </Centered>
  );
}

interface FoundProps {
  /** Finds the tab to show. */
  readonly find: Effect.Effect<TabRef, Reason>;
  readonly id: BrowserId | null;
  readonly onChoose: () => void;
  readonly become: (address: TabAddress) => void;
}

/** Becomes a tab of a browser as soon as it is known which. */
function Found({ id, onChoose, ...search }: FoundProps) {
  const [problem, setProblem] = useState<Error>();
  return problem === undefined ? (
    <Search onProblem={setProblem} {...search} />
  ) : (
    <Refused
      id={id}
      why={problem.message}
      isSuspended={saysSuspended(problem)}
      onAgain={() => {
        setProblem(undefined);
      }}
      onChoose={onChoose}
    />
  );
}

interface SearchProps extends Pick<FoundProps, "find" | "become"> {
  readonly onProblem: (problem: Error) => void;
}

function Search({ find, become, onProblem }: SearchProps) {
  // It is looked for once: whoever wants it anew draws another one.
  const [search] = useState(() => find);
  const tell = useEffectEvent((found: { readonly tab: TabRef } | { readonly error: unknown }) => {
    if ("tab" in found) {
      become(browserAt(found.tab));
    } else {
      onProblem(toldOf(found.error));
    }
  });
  useFork(
    () =>
      Effect.match(search, {
        onSuccess: (tab) => {
          tell({ tab });
        },
        onFailure: (error) => {
          tell({ error });
        },
      }),
    [search],
  );
  return <Opening />;
}

/** For who knows only the browser, such as a message, or a tab from before each had its own. */
function LastTab({
  id,
  shown,
  ...rest
}: Pick<FoundProps, "onChoose" | "become"> & { readonly id: BrowserId; readonly shown: boolean }) {
  const { client } = useAperture();
  // One that nobody sees wakes no browser.
  return shown ? <Found id={id} find={client.lastTab({ id })} {...rest} /> : null;
}

/** A tab that is on its way. */
export function OpeningTab({
  of,
  project,
  become,
}: {
  readonly of: OfOpening;
  readonly project: Project;
  readonly become: (address: TabAddress) => void;
}) {
  const { open } = useAperture();
  return (
    <Found
      id={of.browserId}
      find={open({ ...of, projectId: project.id, isOnPhone: isApertureOnPhone() })}
      become={become}
      onChoose={() => {
        become(chooseAt);
      }}
    />
  );
}

interface SessionTabProps {
  readonly of: OfSession;
  readonly project: Project;
  readonly become: (address: TabAddress) => void;
}

/** A session that a link leads to. It becomes a browser of the project, as one that is chosen under "+", if it is none yet. */
export function SessionTab({ of, project, become }: SessionTabProps) {
  const { browsers, isKnown, error } = useBrowsers();
  const server = useServers()?.find(({ id }) => id === of.serverId);
  if (!isKnown) {
    return <NotKnown error={error} />;
  }
  const own = browsers.find(
    ({ serverId, sessionId, projectId }) =>
      serverId === of.serverId && sessionId === of.sessionId && projectId === project.id,
  );
  return (
    <Session of={of} own={own?.id} project={project} outside={server && addressOfSession(server, of)} become={become} />
  );
}

interface SessionProps extends SessionTabProps {
  /** The browser that the project has for it. */
  readonly own: BrowserId | undefined;
  readonly outside: string | undefined;
}

function Session({ outside, ...seeking }: SessionProps) {
  const [problem, setProblem] = useState<unknown>();
  if (problem === undefined) {
    return <Seeking {...seeking} onProblem={setProblem} />;
  }
  const isGone = saysMissing(problem);
  return (
    <Centered>
      <p role="status">{isGone ? "This browser no longer exists in Aperture." : toldOf(problem).message}</p>
      <div className="flex gap-2">
        {!isGone && (
          <Button
            size="sm"
            onClick={() => {
              setProblem(undefined);
            }}
          >
            Try again
          </Button>
        )}
        {outside !== undefined && (
          <Button
            size="sm"
            variant="outline"
            render={<a href={outside} target="_blank" rel="noreferrer" aria-label="Open in browser" />}
          >
            Open in browser
          </Button>
        )}
      </div>
    </Centered>
  );
}

interface SeekingProps extends Omit<SessionProps, "outside"> {
  readonly onProblem: (problem: unknown) => void;
}

/** Looks once: whoever wants it anew draws another one. */
function Seeking({ of: { serverId, sessionId, tab }, own, project, become, onProblem }: SeekingProps) {
  const attach = useAttach();
  const [search] = useState(() =>
    own === undefined
      ? Effect.map(attach.run({ projectId: project.id, serverId, sessionId, goes: false }), ({ id }) => id)
      : Effect.succeed(own),
  );
  const tell = useEffectEvent((found: { readonly id: BrowserId } | { readonly error: unknown }) => {
    if ("id" in found) {
      become(browserAt({ id: found.id, tab }));
    } else {
      onProblem(found.error);
    }
  });
  useFork(
    () =>
      Effect.match(search, {
        onSuccess: (id) => {
          tell({ id });
        },
        onFailure: (error) => {
          tell({ error });
        },
      }),
    [search],
  );
  return <Opening />;
}
