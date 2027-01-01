import { useSaidView, useSaveView } from "@loft/client/queries/settings";
import type { Project } from "@loft/domain/Project";
import type { Resolved } from "@loft/domain/Settings";
import { viewOf, withValue } from "@loft/domain/ThreadView";
import type { SaidView, ThreadView, ViewKey } from "@loft/domain/ThreadView";
import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { flushSync } from "react-dom";

import { glide } from "#/components/view/glide.ts";
import { useFollowedView } from "#/components/view/useFollowedView.ts";
import type { MadeBy } from "#/components/view/useFollowedView.ts";

type Following = Parameters<typeof useFollowedView>[1];

interface ViewingOptions extends Pick<Following, "inputNow" | "open"> {
  readonly project: Project;
  readonly resolved: Resolved["view"];
  /** What the rows are in. */
  readonly root: RefObject<HTMLElement | null>;
  readonly scroll: RefObject<AnchoredScrollHandle | null>;
}

/** How a conversation looks, and what changes that beside it. */
export function useViewing({ project, resolved, inputNow, open, root, scroll }: ViewingOptions) {
  // An inline change must not rewrite a zone or a parent project for its siblings.
  const local = resolved === undefined || resolved.source.kind === "global" ? undefined : project;
  const pending = useSaidView(local?.id, resolved?.value);
  const says = resolved?.source.enforced ? resolved.value : pending;
  // By hand: the rows of the whole thread are made anew with another one.
  const wanted = useMemo(() => viewOf(says), [says]);
  /** By what the next change was made, if that was here. */
  const made = useRef<MadeBy>(undefined);
  const { view, now, here, point } = useFollowedView(wanted, {
    inputNow,
    open,
    root,
    goBy: (by, { element, part }) => {
      scroll.current?.goBy(by, element, part);
    },
    toEnd: () => {
      scroll.current?.toEnd(true);
    },
    madeBy: () => {
      const by = made.current;
      made.current = undefined;
      return by;
    },
  });
  const [isOpen, setIsOpen] = useState(false);
  const { mutate } = useSaveView();
  const save = (next: SaidView | null, by: MadeBy) => {
    if (resolved?.source.enforced) {
      return;
    }
    made.current = by;
    mutate({ projectId: local?.id, view: next }, { failed: "Couldn't save the view" });
  };
  const change = <Key extends ViewKey>(key: Key, value: ThreadView[Key]) => {
    save(withValue(says, key, value), "step");
  };
  // The menu of a step asks for these once it opens.
  useEffect(() => {
    here.setState({
      change: resolved?.source.enforced ? undefined : change,
      openFields: () => {
        setIsOpen(true);
      },
      glides: (draw) => {
        if (root.current !== null) {
          glide(root.current, () => {
            flushSync(draw);
          });
        }
      },
    });
  });
  return {
    view,
    now,
    here,
    point,
    local,
    preset: resolved?.source.kind === "preset" ? resolved.source : undefined,
    isOpen,
    setIsOpen,
    says,
    reset: () => {
      save(null, "settings");
    },
    say: (next: SaidView) => {
      save(next, "settings");
    },
  };
}
export type Viewing = ReturnType<typeof useViewing>;
