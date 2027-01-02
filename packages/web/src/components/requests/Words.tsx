import { Suspense } from "react";
import type { Request } from "@loft/domain/Request";
import { showHidden } from "@loft/domain/hiddenText";
import { useViewSet } from "@loft/plugin/client/view";
import { Collapsible } from "@loft/ui/Collapsible";
import { later } from "@loft/ui/later";

interface WordsProps {
  readonly of: Pick<Request, "id">;
  readonly children: string;
}

/** What is cut says so: a person must not decide by a half they take for all of it. */
export function Words({ of: { id }, children }: WordsProps) {
  const open = useViewSet("requests");
  return (
    <Collapsible
      className="wrap-anywhere whitespace-pre-wrap select-text"
      folded="6lh"
      expanded={open.has(id)}
      onToggle={() => {
        open.toggle(id);
      }}
    >
      {showHidden(children)}
    </Collapsible>
  );
}

const GitDiff = later(() => import("@loft/ui/EditDiff").then((part) => part.GitDiff));

/** The same of a diff, of which more is in sight: it is what a person decides by. */
export function Changes({ of: { id }, children }: WordsProps) {
  const open = useViewSet("requests");
  const plain = (
    <pre className="rounded-lg bg-muted/60 px-3 py-2 font-mono wrap-anywhere whitespace-pre-wrap select-text">
      {showHidden(children)}
    </pre>
  );
  return (
    <Collapsible
      className="grid gap-2 text-xs"
      folded="20rem"
      expanded={open.has(id)}
      onToggle={() => {
        open.toggle(id);
      }}
    >
      <Suspense fallback={plain}>
        <GitDiff text={children} fallback={plain} />
      </Suspense>
    </Collapsible>
  );
}
