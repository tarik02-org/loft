import { showHidden } from "@loft/domain/hiddenText";
import { saysSomething } from "@loft/domain/Request";
import type { Question, Said } from "@loft/domain/Request";
import { MenuButton } from "@loft/ui/ContextMenu";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { CheckIcon, ChevronDownIcon, CircleIcon } from "lucide-react";
import { useContext, useLayoutEffect, useRef } from "react";

import { ThumbContext } from "#/components/requests/ThumbContext.ts";

interface QuestionTabsProps {
  readonly questions: ReadonlyArray<Question>;
  readonly said: ReadonlyArray<Said>;
  /** The one that is shown. */
  readonly at: number;
  readonly onGo: (index: number) => void;
}

const isSaid = (said: Said | undefined): boolean => said !== undefined && saysSomething(said);

/** Which of the questions are answered, which one is shown, and the way to any other. */
export const QuestionTabs = (props: QuestionTabsProps) =>
  useContext(ThumbContext) ? <Counted {...props} /> : <Tabs {...props} />;

function Counted({ questions, said, at, onGo }: QuestionTabsProps) {
  return (
    <div className="flex items-center justify-between gap-4 text-sm text-muted-foreground">
      <MenuButton
        entries={questions.map(({ name }, index) => ({
          label: showHidden(name),
          ...(isSaid(said[index]) ? { icon: CheckIcon } : {}),
          onSelect: () => {
            onGo(index);
          },
        }))}
        render={<Button variant="ghost-muted" className="-my-2 -ms-3 h-10 px-3 text-sm tabular-nums" />}
      >
        {at + 1} of {questions.length}
        <ChevronDownIcon />
      </MenuButton>
      <span aria-hidden className="flex max-w-1/2 flex-1 justify-end gap-1">
        {questions.map(({ name }, index) => (
          <span key={name} className={cn("h-1 max-w-5.5 flex-1", index <= at ? "bg-primary" : "bg-input")} />
        ))}
      </span>
    </div>
  );
}

function Tabs({ questions, said, at, onGo }: QuestionTabsProps) {
  const list = useRef<HTMLDivElement>(null);
  // Not by `scrollIntoView`, which would scroll the conversation too.
  useLayoutEffect(() => {
    const tab = list.current?.children[at];
    if (list.current === null || !(tab instanceof HTMLElement)) {
      return;
    }
    const { scrollTop, clientHeight } = list.current;
    const [top, bottom] = [tab.offsetTop - 4, tab.offsetTop + tab.offsetHeight + 4];
    if (top < scrollTop) {
      list.current.scrollTop = top;
    } else if (bottom > scrollTop + clientHeight) {
      list.current.scrollTop = bottom - clientHeight;
    }
  }, [at]);
  return (
    <div
      ref={list}
      role="tablist"
      aria-label="Questions"
      // Three rows, and a bit of the next one, which says that there are more. The padding has room for rings.
      className="relative -mx-2 -my-1 flex max-h-28 shrink-0 flex-wrap gap-1 overflow-y-auto p-1"
    >
      {questions.map(({ name }, index) => (
        <Button
          key={name}
          role="tab"
          aria-selected={index === at}
          size="xs"
          variant={index === at ? "secondary" : "ghost-muted"}
          className="max-md:h-10 max-md:px-3 max-md:text-sm"
          onClick={() => {
            onGo(index);
          }}
        >
          {/* As wide as the other, or the tabs would move as one answers. */}
          {isSaid(said[index]) ? (
            <CheckIcon aria-label="Answered" className="text-primary" />
          ) : (
            <CircleIcon aria-hidden className="scale-75 opacity-60" />
          )}
          <span className="max-w-40 truncate">{showHidden(name)}</span>
        </Button>
      ))}
    </div>
  );
}
