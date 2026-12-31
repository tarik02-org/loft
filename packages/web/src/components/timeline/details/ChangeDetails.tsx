import { Suspense } from "react";

import { later } from "@loft/ui/later";
import { cn } from "@loft/ui/utils";
import { MONO } from "#/components/timeline/details/mono.ts";
import { changesOf } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";
import { Path } from "@loft/ui/Path";
import { Problem } from "#/components/timeline/details/Problem.tsx";
import { textIn } from "@loft/client/timeline/toolCalls";

const EditDiff = later(() => import("@loft/ui/EditDiff").then((part) => part.EditDiff));

export function ChangeDetails({ content }: { readonly content: Call }) {
  const path = textIn(content.call, "path");
  if (path === undefined) {
    return undefined;
  }
  if (content.result?.isError === true) {
    return <Problem content={content} />;
  }
  return (
    <div className="space-y-1.5 pb-1.5">
      <div className={cn(MONO, "flex min-w-0 pt-0.5")}>
        <Path path={path} call={content.call} />
      </div>
      {changesOf(content).map(({ before, after }) => (
        <div
          key={`${before}\u0000${after}`}
          className="max-h-80 overflow-auto rounded-md border border-border/70 bg-muted/45"
        >
          <Suspense>
            <EditDiff path={path} before={before} after={after} />
          </Suspense>
        </div>
      ))}
    </div>
  );
}
