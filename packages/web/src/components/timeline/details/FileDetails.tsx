import { CodeLines } from "@loft/ui/Highlighted";
import { cn } from "@loft/ui/utils";
import { isGarbled, readIn } from "@loft/client/timeline/callTexts";
import { MONO } from "#/components/timeline/details/mono.ts";
import type { Call } from "@loft/client/timeline/callTexts";
import { Path } from "@loft/ui/Path";
import { Problem } from "#/components/timeline/details/Problem.tsx";
import { isPicture } from "@loft/client/files/markdownFiles";
import { textIn } from "@loft/client/timeline/toolCalls";

export function FileDetails({ content }: { readonly content: Call }) {
  const { call, result } = content;
  const path = textIn(call, "path");
  if (path === undefined || result?.isError !== false) {
    return <Problem content={content} />;
  }
  if (result.isCleaned === true) {
    return <Path path={path} call={call} />;
  }
  const { code, first, last } = readIn(content);
  const isNoText = isGarbled(content);
  if (isNoText || (code === "" && isPicture(path))) {
    return (
      <div className={cn("flex min-w-0 items-baseline justify-between gap-2", MONO)}>
        <Path path={path} call={call} />
        <span className="shrink-0 text-muted-foreground">{isNoText ? "Not text" : "Image"}</span>
      </div>
    );
  }
  return (
    <section className={cn("rounded-md border border-border/70 bg-muted/45", MONO)}>
      <div className="flex min-w-0 items-baseline justify-between gap-2 border-b border-border/60 px-2.5 py-1.5">
        <Path path={path} call={call} {...(first > 1 ? { line: first } : {})} />
        <span className="shrink-0 text-muted-foreground tabular-nums">
          L{first}-{last}
        </span>
      </div>
      <div className="max-h-64 cursor-text overflow-auto overscroll-y-contain rounded-b-md px-2.5 py-1.5">
        <CodeLines code={code} path={path}>
          {(lines) => (
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3" data-find="" data-answer="">
              {lines.map(({ key, content: line }) => (
                <div key={key} className="contents">
                  <span aria-hidden className="text-right text-faint-foreground tabular-nums select-none">
                    {first + key}
                  </span>
                  <code className="block min-h-[1lh] font-mono wrap-anywhere whitespace-pre-wrap text-foreground/90">
                    {line}
                  </code>
                </div>
              ))}
            </div>
          )}
        </CodeLines>
      </div>
    </section>
  );
}
