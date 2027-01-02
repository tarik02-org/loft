import { Button } from "@loft/ui/button";
import { selectedWords } from "@loft/ui/findRanges";
import { ForwardIcon, QuoteIcon } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { RefObject, SyntheticEvent } from "react";

import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { useCommands } from "@loft/client/commands/offers";
import { placeBeside } from "@loft/ui/placeBeside";
import type { CitedPart } from "@loft/client/conversation/citing";
import { useReferring } from "#/components/timeline/useReferring.ts";
import { useConversation } from "#/dock/panel.ts";

/** The words of an agent, which one answers to. The rest is selected to copy it, and has the menu and the key. */
export const SAID = "data-said";

const stay = (event: SyntheticEvent) => {
  event.preventDefault();
};
/** The selection and the focus stay where they are. */
const BESIDE_WORDS = {
  size: "sm",
  variant: "glass",
  className: "shadow-lg pointer-coarse:h-10 pointer-coarse:px-4",
  onPointerDown: stay,
  onMouseDown: stay,
} as const;

/** A selection by keys or by the handles of a phone goes on for a while. */
const SETTLES = { mouse: 0, keyboard: 150, touch: 300 } as const;
/** A tap may take the selection away before it is known what it was on. */
const LEAVES_MILLISECONDS = 250;

const linesOf = (range: Range) => [...range.getClientRects()].filter(({ width, height }) => width > 0 && height > 0);

const isBackwards = ({ anchorNode, anchorOffset, focusNode, focusOffset }: Selection): boolean =>
  anchorNode !== null &&
  focusNode !== null &&
  (anchorNode === focusNode
    ? focusOffset < anchorOffset
    : (anchorNode.compareDocumentPosition(focusNode) & Node.DOCUMENT_POSITION_PRECEDING) !== 0);

const answerOf = (node: Node) => node.parentElement?.closest(`[${SAID}]`) ?? null;

/** Whether all that is selected is of one answer. */
function isInAnswer(root: HTMLElement | null): boolean {
  const words = selectedWords();
  const answer = words === undefined ? null : answerOf(words.startContainer);
  return (
    words !== undefined && answer !== null && answer === answerOf(words.endContainer) && root?.contains(answer) === true
  );
}

/** The same as before where there was none, so that nothing is drawn. */
const none = (parts: ReadonlyArray<CitedPart>): ReadonlyArray<CitedPart> => (parts.length === 0 ? parts : []);

interface CiteButtonProps {
  /** What the rows of the conversation are in. */
  readonly root: RefObject<HTMLElement | null>;
  readonly selected: () => ReadonlyArray<CitedPart>;
  readonly cite: (parts: ReadonlyArray<CitedPart>) => void;
}

/** Beside what is selected in an answer, for as long as it is. */
export function CiteButton({ root, selected, cite }: CiteButtonProps) {
  /** What it cites, from when it came: a tap on it may have ended the selection. */
  const [parts, setParts] = useState<ReadonlyArray<CitedPart>>([]);
  const refer = useReferring();
  const button = useRef<HTMLDivElement>(null);
  const isTouch = useRef(false);
  const { labelOf } = useShortcuts();
  const { isInSight } = useConversation();

  /** It moves without being drawn again, as it goes with each step of the scroll. */
  const place = useEffectEvent(() => {
    const [element, rows, selection] = [button.current, root.current, window.getSelection()];
    const page = element?.offsetParent;
    if (element === null || rows === null || page === null || page === undefined) {
      return;
    }
    const words = selectedWords();
    if (selection === null || words === undefined) {
      return;
    }
    const lines = linesOf(words);
    const [first, last] = [lines[0], lines.at(-1)];
    const at =
      first === undefined || last === undefined
        ? undefined
        : placeBeside({
            first,
            last,
            isBackwards: isBackwards(selection),
            isTouch: isTouch.current,
            within: rows.getBoundingClientRect(),
            size: { width: element.offsetWidth, height: element.offsetHeight },
          });
    element.style.visibility = at === undefined ? "hidden" : "visible";
    if (at !== undefined) {
      const { left, top } = page.getBoundingClientRect();
      element.style.translate = `${Math.round(at.x - left)}px ${Math.round(at.y - top)}px`;
    }
  });
  const look = useEffectEvent(() => {
    setParts(isInAnswer(root.current) ? selected() : []);
  });
  useLayoutEffect(() => {
    place();
  });

  useEffect(() => {
    let timer: number | undefined;
    let isDown = false;
    let by: keyof typeof SETTLES = "mouse";
    const lookIn = (milliseconds: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(look, milliseconds);
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) {
        // The menu that comes has it too.
        window.clearTimeout(timer);
        setParts([]);
        return;
      }
      by = event.pointerType === "touch" ? "touch" : "mouse";
      isTouch.current = by === "touch";
      isDown = true;
    };
    const onUp = () => {
      if (!isDown) {
        return;
      }
      isDown = false;
      lookIn(SETTLES[by]);
    };
    const onKeyDown = () => {
      if (!isDown) {
        by = "keyboard";
        isTouch.current = false;
      }
    };
    const onSelection = () => {
      if (window.getSelection()?.isCollapsed !== false) {
        lookIn(isTouch.current ? LEAVES_MILLISECONDS : 0);
      } else if (!isDown) {
        if (isTouch.current) {
          // The handle that is dragged may be on its way to where the button stands.
          setParts(none);
        }
        lookIn(SETTLES[by]);
      }
    };
    const onMove = () => {
      place();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointerup", onUp, true);
    // A phone takes the finger over once it selects with it.
    document.addEventListener("pointercancel", onUp, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("selectionchange", onSelection);
    document.addEventListener("scroll", onMove, { capture: true, passive: true });
    window.addEventListener("resize", onMove);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onUp, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("selectionchange", onSelection);
      document.removeEventListener("scroll", onMove, { capture: true });
      window.removeEventListener("resize", onMove);
    };
  }, []);

  const isShown = parts.length > 0;
  useEffect(() => {
    if (!isShown) {
      return undefined;
    }
    // Before all else that listens: while the button is there, the key only takes it away.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        setParts([]);
      }
    };
    window.addEventListener("keydown", onEscape, true);
    return () => {
      window.removeEventListener("keydown", onEscape, true);
    };
  }, [isShown]);

  const citeAll = (all: ReadonlyArray<CitedPart>) => {
    setParts([]);
    window.getSelection()?.removeAllRanges();
    cite(all);
  };
  useCommands(
    {
      "message.cite": () => {
        citeAll(selected());
      },
    },
    { when: () => isInSight() && selected().length > 0 },
  );

  if (!isShown) {
    return null;
  }
  const { forward } = refer(parts);
  return (
    <div
      ref={button}
      role="group"
      aria-label="Selection"
      className="absolute start-0 top-0 z-30 flex gap-1 opacity-100 transition-opacity duration-100 motion-reduce:transition-none starting:opacity-0"
    >
      <Button
        title={withKeys("Cite", labelOf("message.cite"))}
        {...BESIDE_WORDS}
        onClick={() => {
          citeAll(parts);
        }}
      >
        <QuoteIcon aria-hidden />
        Cite
      </Button>
      {forward !== false && (
        <Button
          {...BESIDE_WORDS}
          onClick={() => {
            setParts([]);
            forward.onSelect();
          }}
        >
          <ForwardIcon aria-hidden />
          Forward
        </Button>
      )}
    </div>
  );
}
