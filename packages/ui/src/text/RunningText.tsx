import type { ComponentProps, ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "#/base/utils.ts";

const Heading = ({ children }: ComponentProps<"strong">) => <strong data-part="heading">{children}</strong>;
// Those of a table have nothing between them, not even a space.
const Cell = ({ children }: ComponentProps<"span">) => <span data-part="cell">{children} </span>;

/** What is left of Markdown in a text that runs on. Everything else is only its words. */
const LEFT = "strong em del code p ul ol li table th td img h1 h2 h3 h4 h5 h6".split(" ");
const components: Components = {
  h1: Heading,
  h2: Heading,
  h3: Heading,
  h4: Heading,
  h5: Heading,
  h6: Heading,
  p: ({ children }) => <span data-part="paragraph">{children}</span>,
  table: ({ children }) => <span data-part="table">{children}</span>,
  th: Cell,
  td: Cell,
  // Its words: a picture is as high as many lines, and nobody is asked for it.
  img: ({ alt }) => <span data-part="picture">{alt}</span>,
};

interface RunningTextProps {
  readonly text: string;
  /** In the first line of it, such as a sign. */
  readonly before?: ReactNode;
  /** Such as after how many lines it ends: all of it is lines of the same height. */
  readonly className?: string;
}

/** Markdown where there is room for a few lines: its words in one text, without gaps, blocks or anything to press. */
export const RunningText = ({ text, before, className }: RunningTextProps) => (
  <div dir="auto" className={cn("running-text wrap-anywhere", className)}>
    {before}
    <ReactMarkdown remarkPlugins={[remarkGfm]} allowedElements={LEFT} unwrapDisallowed components={components}>
      {text}
    </ReactMarkdown>
  </div>
);
