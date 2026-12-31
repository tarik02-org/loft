import { Fragment, Suspense } from "react";

import { answerOf } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";
import { textIn } from "@loft/client/timeline/toolCalls";
import { later } from "@loft/ui/later";
import { Path } from "@loft/ui/Path";
import { cn } from "@loft/ui/utils";
import { MONO } from "#/components/timeline/details/mono.ts";
import { Problem } from "#/components/timeline/details/Problem.tsx";

const GitDiff = later(() => import("@loft/ui/EditDiff").then((part) => part.GitDiff));

function marked(line: string, text: string | undefined) {
  // Git accepts expressions. Only mark literals, without running a pattern from a call in the page.
  if (!text || /[.*+?^${}()|[\]\\]/.test(text)) {
    return line;
  }
  const parts = [];
  let start = 0;
  for (let hit = line.indexOf(text); hit !== -1; hit = line.indexOf(text, start)) {
    parts.push(
      line.slice(start, hit),
      <mark key={hit} className="rounded-xs bg-warning/25 text-inherit">
        {text}
      </mark>,
    );
    start = hit + text.length;
  }
  parts.push(line.slice(start));
  return parts;
}

function matches(call: Call["call"], lines: ReadonlyArray<string>) {
  const files = new Map<string, Array<{ number: string; line: string }>>();
  for (const row of lines) {
    const [, path, number, line] = /^(.+?):(\d+):(.*)$/s.exec(row) ?? [];
    if (path === undefined || number === undefined || line === undefined) {
      return undefined;
    }
    const group = files.get(path) ?? [];
    group.push({ number, line });
    files.set(path, group);
  }
  const text = textIn(call, "text");
  return [...files].map(([path, rows]) => (
    <section key={path} className="rounded-md border border-border/70 bg-muted/45">
      <div className="flex border-b border-border/60 px-2.5 py-1">
        <Path isAnswer call={call} path={path} />
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 px-2.5 py-1" data-find="" data-answer="">
        {rows.map(({ number, line }) => (
          <Fragment key={number}>
            <span aria-hidden className="text-right text-faint-foreground tabular-nums select-none">
              {number}
            </span>
            <code className="font-mono wrap-anywhere text-foreground/90">{marked(line, text)}</code>
          </Fragment>
        ))}
      </div>
    </section>
  ));
}

function history(lines: ReadonlyArray<string>) {
  const commits = [];
  for (const line of lines) {
    const [, hash, by, subject] = /^([a-f0-9]{4,64}) (?:(\d{4}-\d\d-\d\d .*?:) )?(.+)$/.exec(line) ?? [];
    if (hash === undefined || subject === undefined) {
      return undefined;
    }
    commits.push(
      <li key={hash} className="flex gap-2">
        <code className="text-muted-foreground">{hash}</code>
        <span>
          {by !== undefined && <span className="text-faint-foreground">{by} </span>}
          {subject}
        </span>
      </li>,
    );
  }
  return (
    <ul data-find="" data-answer="">
      {commits}
    </ul>
  );
}

export function LookDetails({ content }: { readonly content: Call }) {
  const { call, result } = content;
  if (result?.isError === true) {
    return <Problem content={content} />;
  }
  const output = answerOf(content);
  if (output === "") {
    return undefined;
  }
  const raw = (
    <pre data-find="" data-answer="" className={cn(MONO, "wrap-anywhere text-muted-foreground")}>
      {output}
    </pre>
  );
  const lines = output.replace(/\n$/, "").split(/\r?\n/);
  function details() {
    switch (textIn(call, "for")) {
      case "text":
        return matches(call, lines);
      case "history":
        return history(lines);
      case "files":
        return lines.includes("") || output === "There is nothing." ? undefined : (
          <ul>
            {lines.map((path) => (
              <li className="flex" key={path}>
                <Path isAnswer path={path} call={call} />
              </li>
            ))}
          </ul>
        );
      case "change":
        return (
          <Suspense>
            <GitDiff text={output} fallback={raw} />
          </Suspense>
        );
      case undefined:
      default:
        return undefined;
    }
  }
  return (
    <div className={cn(MONO, "max-h-80 space-y-1.5 overflow-auto overscroll-contain wrap-anywhere")}>
      {details() ?? raw}
    </div>
  );
}
