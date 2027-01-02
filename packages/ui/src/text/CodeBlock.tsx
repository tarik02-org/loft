import { WrapTextIcon } from "lucide-react";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";

import { CopyButton } from "#/base/parts.tsx";
import { Button } from "#/base/button.tsx";
import type { Toggles } from "#/page/kept.ts";
import { Highlighted } from "#/text/Highlighted.tsx";
import type { Numbered } from "#/text/lines.ts";

/** What is changed about the blocks of code, by where they begin in the text: that stays as more is written. */
export const WrapsContext = createContext<Toggles>({ has: () => false, toggle: () => undefined });
/** Where in the text the part begins that is drawn. */
export const StartContext = createContext(0);

export interface CodeBlockProps extends Numbered {
  readonly start: number;
  readonly code: string;
  readonly language: string;
  readonly title: string | undefined;
}

interface CodeFrameProps extends CodeBlockProps {
  /** Beside what it is called. */
  readonly note?: ReactNode;
  /** Before the other buttons. */
  readonly action?: ReactNode;
  /** Whether its code is in sight, and not something in its place. */
  readonly isCode?: boolean;
  readonly children: (source: ReactNode) => ReactNode;
}

/** The ground and the head of a block of code, around its source or what is made of that. */
export function CodeFrame({
  start,
  code,
  language,
  title,
  note,
  action,
  isCode = true,
  children,
  ...numbered
}: CodeFrameProps) {
  const wraps = useContext(WrapsContext);
  const id = String(useContext(StartContext) + start);
  const wrapped = wraps.has(id);
  return (
    <div
      {...numbered}
      dir="ltr"
      className="prose-code my-[0.65rem] overflow-hidden rounded-lg bg-code text-start leading-snug"
      data-language={language}
      data-wrap={wrapped}
    >
      <div
        data-find="off"
        className="flex text-muted-foreground items-center justify-between gap-2 pt-1.5 pr-1.5 pb-0 pl-3 select-none"
      >
        <span className="flex min-w-0 items-baseline gap-2 text-2xs">
          <span className="truncate font-mono">{title ?? language}</span>
          {note}
        </span>
        <span className="flex items-center gap-0.5">
          {action}
          {isCode && (
            <Button
              size="icon-xs"
              variant={wrapped ? "secondary" : "ghost-muted"}
              aria-pressed={wrapped}
              aria-label={wrapped ? "Disable line wrap" : "Wrap lines"}
              onClick={() => {
                wraps.toggle(id);
              }}
            >
              <WrapTextIcon className="size-3" />
            </Button>
          )}
          <CopyButton text={code} label="Copy code" size="icon-xs" />
        </span>
      </div>
      {children(
        <pre>
          <code>
            <Highlighted code={code} language={language} />
          </code>
        </pre>,
      )}
    </div>
  );
}

export const CodeBlock = (props: CodeBlockProps) => <CodeFrame {...props}>{(source) => source}</CodeFrame>;
