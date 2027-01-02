import { usePreference } from "@loft/plugin/client/view";
import { onResize } from "@loft/ui/onResize";
import * as Schema from "effect/Schema";
import { useEffect, useLayoutEffect, useState } from "react";
import type { RefObject } from "react";

import { useCommands } from "@loft/client/commands/offers";
import { useConversation } from "#/dock/panel.ts";

/** How wide a page has to be for the card to stand beside its text, in `rem`. */
const LEAST_WIDTH = 63.25;
/** The same for the settings of the view: who has them open wants to see what they change. */
const LEAST_FOR_VIEW = 44;

export const hasRoomForGlance = (width: number, least = LEAST_WIDTH) =>
  width >= least * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);

/** The text stays in the middle while there is room, then goes to the left, and is narrower at last. */
export const BESIDE_GLANCE =
  "[--glance-inset:max(0px,min(var(--glance-room)-var(--workspace-gutter),2*var(--glance-room)+var(--chat-content-max-width)-100cqw))] [--glance-room:calc(var(--glance-width)+--spacing(11))]";

export interface GlanceState {
  /** Whether there is room for the card beside the text. Where there is not, it opens over it. */
  readonly isBeside: boolean;
  readonly isViewBeside: boolean;
  readonly isOpen: boolean;
  /** While the text makes room for it, or takes that back. */
  readonly isMoving: boolean;
  /** While its blocks are put in order, instead of being read. */
  readonly isArranging: boolean;
  /** Opens it for that if it is not. */
  readonly arrange: (isArranging: boolean) => void;
  readonly toggle: () => void;
  readonly close: () => void;
}

/** More than `--fold-duration`, so that a slow frame does not cut it off. */
const MOVES_MILLISECONDS = 400;

/**
 * Whether the card beside a thread is open. Beside the text it is the same for all threads, and stays as it was
 * left. Over the text it is there for a look, and gone with the next click.
 */
export function useGlance(page: RefObject<HTMLElement | null>): GlanceState {
  const [isShown, setShown] = usePreference("glance/open", Schema.Boolean, true);
  const [isBeside, setBeside] = useState(false);
  const [isViewBeside, setViewBeside] = useState(false);
  const [isOver, setOver] = useState(false);
  const [isMoving, setMoving] = useState(false);
  const [isWanted, setWanted] = useState(false);
  const { isInSight } = useConversation();
  useLayoutEffect(() => {
    const element = page.current;
    if (element === null) {
      return undefined;
    }
    const measure = () => {
      const width = element.clientWidth;
      // A tab in the back has no size.
      if (width > 0) {
        const hasRoom = hasRoomForGlance(width);
        setBeside(hasRoom);
        setViewBeside(hasRoomForGlance(width, LEAST_FOR_VIEW));
        if (hasRoom) {
          setOver(false);
        }
      }
    };
    measure();
    return onResize([element], measure);
  }, [page]);
  useEffect(() => {
    if (!isMoving) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setMoving(false);
    }, MOVES_MILLISECONDS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isMoving]);
  const toggle = () => {
    if (isBeside) {
      setMoving(true);
      setShown(!isShown);
    } else {
      setOver(!isOver);
    }
  };
  const isOpen = isBeside ? isShown : isOver;
  // Who closes it is done with that.
  if (isWanted && !isOpen) {
    setWanted(false);
  }
  const arrange = (isArranging: boolean) => {
    if (isArranging && !isOpen) {
      toggle();
    }
    setWanted(isArranging);
  };
  useCommands(
    {
      "glance.toggle": toggle,
      "glance.arrange": () => {
        arrange(true);
      },
    },
    { when: isInSight, isInDialog: isOver, standings: () => ({ "glance.toggle": { isChecked: isOpen } }) },
  );
  return {
    isBeside,
    isViewBeside,
    isMoving,
    isOpen,
    isArranging: isWanted,
    arrange,
    toggle,
    close: () => {
      setOver(false);
    },
  };
}
