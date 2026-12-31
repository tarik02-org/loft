import type { ToolCall } from "@loft/domain/Thread";
import { FileName } from "#/text/FileName.tsx";
import { Tip } from "#/base/Tip.tsx";

/** Where a call works, as far as it says that itself. */
const whereOf = ({ arguments: { at } }: ToolCall) => (typeof at === "string" ? { at } : {});

export const Path = ({
  path,
  line,
  call,
  isAnswer = false,
}: {
  readonly path: string;
  readonly line?: number;
  readonly call: ToolCall;
  readonly isAnswer?: boolean;
}) => {
  const name = path.lastIndexOf("/") + 1;
  return (
    <Tip says={path} whenCut>
      <span
        dir="ltr"
        className={isAnswer ? "min-w-0 wrap-anywhere" : "min-w-0 truncate"}
        data-find=""
        data-answer={isAnswer ? "" : undefined}
      >
        <FileName
          file={{ name: path, ...(line === undefined ? {} : { line }), ...whereOf(call) }}
          className="text-foreground/90"
        >
          <span className="text-faint-foreground">{path.slice(0, name)}</span>
          {path.slice(name)}
        </FileName>
      </span>
    </Tip>
  );
};
