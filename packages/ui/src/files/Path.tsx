import type { ToolCall } from "@loft/domain/Thread";
import { FileName } from "#/text/FileName.tsx";
import { Tip } from "#/base/Tip.tsx";

/** Where a call works, as far as it says that itself. */
const whereOf = ({ arguments: { at } }: ToolCall) => (typeof at === "string" ? { at } : {});

export const Path = ({
  path,
  line,
  call,
}: {
  readonly path: string;
  readonly line?: number;
  readonly call: ToolCall;
}) => {
  const name = path.lastIndexOf("/") + 1;
  return (
    <Tip says={path} whenCut>
      <span dir="ltr" className="min-w-0 truncate" data-find="">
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
