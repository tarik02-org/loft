import { Button } from "@loft/ui/button";
import { CITED } from "@loft/ui/flight";
import { ReplyIcon } from "lucide-react";
import { useContext, useRef, useState } from "react";
import type { PointerEvent, ReactNode, SyntheticEvent } from "react";

import { SAID } from "#/components/cite/CiteButton.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";

const LISTS = "ol, ul";

/** The innermost item at the pointer. Beside its words, where its number stands, it is the one at that height. */
function itemAt(target: Element, y: number, answer: Element): Element | undefined {
  // What somebody said elsewhere is drawn with lists that are none of the answer's.
  const from = target.closest(`[${CITED}]`)?.parentElement ?? target;
  if (from.closest("blockquote, pre, table") !== null) {
    return undefined;
  }
  const found = from.closest(`.prose > p, li, ${LISTS}`);
  if (found === null || !answer.contains(found)) {
    return undefined;
  }
  return found.matches("p, li")
    ? found
    : [...found.children].find((item) => {
        const { top, bottom } = item.getBoundingClientRect();
        return top <= y && y < bottom;
      });
}

/** Without the lists in it, whose items are answered by themselves. */
function wordsOf(item: Element): Range {
  const words = document.createRange();
  words.selectNodeContents(item);
  const list = [...item.children].find((child) => child.matches(LISTS));
  if (list !== undefined) {
    words.setEndBefore(list);
  }
  return words;
}

interface Pointed {
  readonly item: Element;
  readonly left: number;
  readonly top: number;
  readonly height: number;
}

interface ItemReplyProps {
  /** What is still being said has no place that a quotation could lead to. */
  readonly isOff: boolean;
  readonly children: ReactNode;
}

/** The words of an answer. The paragraph or list item under the mouse has a button that cites it, as `CiteButton` does. */
export function ItemReply({ isOff, children }: ItemReplyProps) {
  const { cite, selected } = useContext(TimelineContext);
  const [pointed, setPointed] = useState<Pointed>();
  const answer = useRef<HTMLDivElement>(null);
  const beside = useRef<HTMLDivElement>(null);

  const onPointerMove = ({ target, pointerType, buttons, clientY }: PointerEvent) => {
    if (answer.current === null || !(target instanceof Element) || beside.current?.contains(target) === true) {
      return;
    }
    // With a button down, somebody selects.
    const item =
      isOff || pointerType === "touch" || buttons !== 0 ? undefined : itemAt(target, clientY, answer.current);
    if (item === pointed?.item) {
      return;
    }
    const block = item?.parentElement;
    if (item === undefined || block === null || block === undefined) {
      setPointed(undefined);
      return;
    }
    const [at, { left, top }] = [item.getBoundingClientRect(), answer.current.getBoundingClientRect()];
    setPointed({ item, left: block.getBoundingClientRect().left - left, top: at.top - top, height: at.height });
  };
  return (
    <div
      className="relative"
      onPointerMove={onPointerMove}
      onPointerLeave={() => {
        setPointed(undefined);
      }}
    >
      <div ref={answer} {...{ [SAID]: "" }}>
        {children}
      </div>
      {pointed !== undefined && !isOff && (
        // As high as the item, so that the way there from any of its lines leads past nothing else.
        <div
          ref={beside}
          className="absolute -translate-x-full"
          style={{ left: pointed.left, top: pointed.top, height: pointed.height }}
        >
          <div className="flex h-[calc(var(--font-size-prose)*var(--leading-prose))] items-center">
            <Button
              size="icon-micro"
              variant="ghost-muted"
              title="Reply to this item"
              aria-label="Reply to this item"
              // Who uses the keyboard selects the words, and has a key for them.
              tabIndex={-1}
              onMouseDown={stay}
              onClick={() => {
                setPointed(undefined);
                cite(selected(wordsOf(pointed.item)));
              }}
            >
              <ReplyIcon aria-hidden />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The focus stays where it is, until the quotation has it. */
function stay(event: SyntheticEvent) {
  event.preventDefault();
}
