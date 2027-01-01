import { ThreadIdContext } from "@loft/client/thread/longParts";
import { makeTimeline } from "@loft/client/timeline/makeTimeline";
import { makeNames, makePlaces } from "@loft/client/timeline/names";
import { usePluginCalls } from "@loft/client/timeline/pluginCalls";
import type { Row } from "@loft/client/timeline/row";
import type { ThreadLook, ThreadView, ViewKey } from "@loft/domain/ThreadView";
import { useFork } from "@loft/plugin/client/effects";
import { useCalm } from "@loft/ui/appearance";
import { cn } from "@loft/ui/utils";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Ref } from "react";

import { AsksLookContext } from "#/components/requests/asksLook.ts";
import type { AsksLook } from "#/components/requests/asksLook.ts";
import { makeNearRows } from "#/components/timeline/nearRows.ts";
import { DrawnRows } from "#/components/timeline/Timeline.tsx";
import { ALL, PICTURED, SOME, turnAt } from "#/components/view/pictured.ts";
import type { Scene } from "#/components/view/pictured.ts";
import { useFollowedView } from "#/components/view/useFollowedView.ts";
import { useStage } from "#/components/view/useStage.ts";
import { ViewContext } from "#/components/view/viewHere.ts";

const A_WORD_MILLISECONDS = 80;

const NOTHING_OPEN: ReadonlySet<string> = new Set();

/**
 * Without a place in a thread nothing can be done with a row, and no plugin is asked about it. The same one each time, as
 * a row that is another one is drawn anew.
 */
function makePlaceless() {
  const known = new WeakMap<Row, Row>();
  return (row: Row): Row => {
    if (row.kind !== "user" && row.kind !== "assistant") {
      return row;
    }
    const made = known.get(row) ?? { ...row, item: undefined };
    known.set(row, made);
    return made;
  };
}

/** What rows are drawn by, as in a thread: what comes and goes there does so here. */
function useDrawn(rows: ReadonlyArray<Row>, open: ReadonlySet<string>) {
  const [namesOf] = useState(makeNames);
  const [placesOf] = useState(makePlaces);
  const [placeless] = useState(makePlaceless);
  const [near] = useState(makeNearRows);
  const names = namesOf(rows, () => true);
  useLayoutEffect(() => {
    near.add(rows.map(({ id }) => id));
  });
  return {
    rows: rows.map(placeless),
    open,
    nameOf: (id: string) => names.of.get(id) ?? id,
    arriving: names.arriving,
    gone: placesOf(names.gone),
    near,
  };
}

/** How many words of the answer there are by now. It is written once each time that somebody comes to the scene for it. */
function useWords(scene: Scene): number {
  const isCalm = useCalm();
  const [written, setWritten] = useState({ scene, words: 1 });
  const words = written.scene === scene ? written.words : 1;
  const isWriting = scene.moment === "writing" && !isCalm && words < ALL;
  useFork(() => {
    if (!isWriting) {
      return undefined;
    }
    const write = Effect.sync(() => {
      setWritten((now) => ({ scene, words: now.scene === scene ? now.words + 1 : 1 }));
    });
    return Effect.schedule(write, Schedule.spaced(A_WORD_MILLISECONDS));
  }, [isWriting, scene]);
  return isCalm ? SOME : words;
}

export interface PictureHandle {
  /** Marks what a value is about. */
  readonly point: (key: ViewKey | undefined) => void;
}
interface ThreadPictureProps {
  readonly view: ThreadView;
  readonly answers: ThreadLook["answers"];
  readonly asks: AsksLook;
  readonly scene: Scene;
  readonly handle?: Ref<PictureHandle>;
  readonly className?: string;
}

/** How a thread looks by what is chosen, made of its own rows. */
export function ThreadPicture({ view: wanted, answers, asks, scene, handle, className }: ThreadPictureProps) {
  // Words of plugins are in it.
  usePluginCalls();
  const root = useRef<HTMLDivElement>(null);
  const stage = useStage({ ...asks, scene }, root);
  const input = turnAt(stage.scene.moment, useWords(stage.scene), stage.scene.since);
  const [names, setNames] = useState<ReadonlySet<string>>(NOTHING_OPEN);
  const { view, now, here, point } = useFollowedView(wanted, {
    inputNow: () => input,
    open: { names, set: setNames },
    root,
    goBy: (by) => {
      if (root.current?.firstElementChild instanceof HTMLElement) {
        root.current.firstElementChild.scrollTop += by;
      }
    },
    madeBy: () => "settings",
    isOnWay: stage.isOnWay || stage.scene !== scene,
  });
  useImperativeHandle(handle, () => ({ point }), [point]);
  const [rowsOf] = useState(makeTimeline);
  const drawn = useDrawn(rowsOf({ ...input, expanded: names, look: { view, answers, now } }), names);
  return (
    <div ref={root} className={cn("relative overflow-hidden", className)}>
      {/* From the top as long as there is room, and else with its end in sight. */}
      <div
        data-anchored-scroll=""
        className="[container-type:size] flex h-full flex-col-reverse overflow-y-auto overscroll-y-contain mask-t-from-[calc(100%-1.25rem)] px-4 max-md:px-3"
      >
        <div aria-hidden inert className="mx-auto mb-auto w-full max-w-140 pt-4">
          <ThreadIdContext value={PICTURED}>
            <AsksLookContext value={stage.asks}>
              <ViewContext value={here}>
                <DrawnRows {...drawn} isAtEnd />
              </ViewContext>
            </AsksLookContext>
          </ThreadIdContext>
        </div>
      </div>
    </div>
  );
}
