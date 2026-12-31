import { useFork } from "@loft/plugin/client/effects";
import { useConnectedSession } from "@aperture-browser/session-react";
import type { Session } from "@aperture-browser/session-react";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { useCallback, useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import type { Admission, BrowserId } from "../Browser.ts";
import type { Live } from "../client/merging.ts";
import { othersAt } from "../client/people.ts";
import type { Seat } from "../client/seating.ts";
import { saysSuspended, toldOf } from "../client/told.ts";
import { useAperture, useWatching } from "./aperture.ts";
import { ASKING } from "./seats.ts";
import type { SeatState } from "./seats.ts";

type Snapshot = ReturnType<Session["getSnapshot"]>;

/**
 * How long one stays connected while nobody looks at it, in milliseconds. It could for as long as the app keeps it, but
 * Aperture cannot be told yet that nobody looks: what is copied in the browser still goes into the clipboard of the
 * person, and the page keeps the size it has here on their other devices.
 */
const UNSEEN = 25_000;

/** Holds the connections to browsers that tabs have claimed, and says what comes over them. */
export default function Connections({ seats }: { readonly seats: ReadonlyArray<Seat> }) {
  return seats.map((seat) => <Connection key={seat.key} seat={seat} />);
}

/** One connection. Each has a ticket of its own, and gets another one if it has to begin anew: they last ten minutes. */
function Connection({ seat }: { readonly seat: Seat }) {
  const [round, setRound] = useState(0);
  const again = useCallback(() => {
    setRound((before) => before + 1);
  }, []);
  return <Asked key={round} seat={seat} onAgain={again} />;
}

interface AskedProps {
  readonly seat: Seat;
  /** Begins anew, with another ticket. */
  readonly onAgain: () => void;
}

function Asked({ seat, onAgain }: AskedProps) {
  const { client, seats } = useAperture();
  const { key, id, isFree } = seat;
  const [admission, setAdmission] = useState<Admission>();
  const [isRefused, setIsRefused] = useState(false);
  useLeft(id, isFree && isRefused);
  useFork(() => {
    seats.tell(key, ASKING);
    return Effect.match(client.admit({ id }), {
      onFailure: (problem) => {
        setIsRefused(true);
        seats.tell(key, {
          _tag: "Refused",
          why: toldOf(problem).message,
          isSuspended: saysSuspended(problem),
          again: onAgain,
        });
      },
      onSuccess: setAdmission,
    });
  }, [client, seats, key, id, onAgain]);
  return admission === undefined ? null : <Admitted seat={seat} admission={admission} onExpired={onAgain} />;
}

interface AdmittedProps {
  readonly seat: Seat;
  readonly admission: Admission;
  /** Its connection was lost, and its ticket lets nobody in any more. */
  readonly onExpired: () => void;
}

function Admitted({ seat, admission: { url, ticket, goodFor }, onExpired }: AdmittedProps) {
  const { seats, sees, opened } = useAperture();
  const { key, id, tab, isFree } = seat;
  useWatching(id);
  const [since] = useState(() => performance.now());
  const { session, reconnect } = useConnectedSession({ url, token: ticket, tab });
  const isExpired = useEffectEvent(() => performance.now() - since > goodFor);
  const expire = useEffectEvent(onExpired);
  const connectAgain = useEffectEvent(() => {
    if (isExpired()) {
      expire();
    } else {
      reconnect();
    }
  });
  useEffect(() => {
    const state: SeatState = { _tag: "Open", session, reconnect: () => connectAgain() };
    seats.tell(key, state);
  }, [seats, key, session]);

  // One that has ended is not made again before somebody looks, or it would wake a browser that sleeps by now.
  const [wasOpen, setWasOpen] = useState(false);
  if (session !== null && !wasOpen) {
    setWasOpen(true);
  }
  const isClosed = useIsClosed(session);
  useLeft(id, isFree && (isClosed || (session === null && wasOpen)));
  useEffect(() => {
    if (!isFree) {
      return undefined;
    }
    const later = window.setTimeout(() => {
      seats.leave(id);
    }, UNSEEN);
    return () => {
      window.clearTimeout(later);
    };
  }, [seats, id, isFree]);
  // Nobody would know where a sound comes from. What the person has muted stays so.
  useEffect(() => {
    if (!isFree || session === null || session.getSnapshot().muted.includes(tab)) {
      return undefined;
    }
    session.setMuted(tab, true);
    return () => {
      session.setMuted(tab, false);
    };
  }, [session, isFree, tab]);

  // Several of them ask one after the other, and each time the answer is what was asked for last.
  useEffect(() => {
    session?.select(tab);
  }, [session, tab]);

  /** Answers which tab is selected now. */
  const look = useEffectEvent(({ connection, targets, selected, restoring }: Snapshot, before: number | undefined) => {
    if (connection.state === "closed" && !isFree && isExpired()) {
      expire();
    }
    if (connection.state !== "open" || restoring !== undefined || targets.length === 0) {
      return selected;
    }
    // The session goes on to another tab by itself only if this one is gone, or if the person opened that one here.
    if (
      selected !== undefined &&
      selected !== before &&
      selected !== tab &&
      !isFree &&
      targets.some((target) => target.tab === tab)
    ) {
      opened({ id, from: tab, tab: selected });
    }
    return selected;
  });
  useEffect(() => {
    if (session === null) {
      return undefined;
    }
    let selected: number | undefined;
    let shown: Omit<Live, "id"> | undefined;
    const listen = () => {
      const snapshot = session.getSnapshot();
      const { connection, targets, restoring, presence } = snapshot;
      // Not while it wakes: its tabs come one by one then, and none of them was closed.
      if (connection.state === "open" && restoring === undefined && (targets.length > 0 || shown !== undefined)) {
        const tabs = targets.map((target) => ({ tab: target.tab, title: target.title, url: target.url }));
        const now = { tabs, shared: presence === undefined ? [] : othersAt(presence) };
        if (!Equal.equals(now, shown)) {
          shown = now;
          sees(key, { id, ...now });
        }
      }
      selected = look(snapshot, selected);
    };
    listen();
    const unsubscribe = session.subscribe(listen);
    return () => {
      unsubscribe();
      sees(key, undefined);
    };
  }, [session, sees, key, id]);
  return null;
}

/** Lets go of a connection that nobody looks at. */
function useLeft(id: BrowserId, isOver: boolean) {
  const { seats } = useAperture();
  useEffect(() => {
    if (isOver) {
      seats.leave(id);
    }
  }, [seats, id, isOver]);
}

const NEVER = () => () => undefined;
const useIsClosed = (session: Session | null): boolean =>
  useSyncExternalStore(session?.subscribe ?? NEVER, () => session?.getSnapshot().connection.state === "closed");
