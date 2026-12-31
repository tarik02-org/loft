import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import { usePageProperties } from "@loft/plugin/client/known";
import { useViewRef } from "@loft/plugin/client/view";
import { PageApart } from "@loft/plugin/kit/PageApart";
import { Tip } from "@loft/ui/Tip";
import { useMode } from "@loft/ui/appearance";
import { Button } from "@loft/ui/button";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Schema from "effect/Schema";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import { useChosen, useCraft, useShowing, useSight, useVersion } from "../client/crafts.ts";
import { dressIn } from "../dress.ts";
import { placeOf } from "../client/versions.ts";

interface CraftTabProps {
  readonly projectId: ProjectId;
  readonly file: FileAddress;
  /** Whether it is in sight: the file is followed only then. */
  readonly isShown: boolean;
}

/** A file of HTML as a page, and the versions of it that an agent has shown. */
export function CraftTab({ projectId, file, isShown }: CraftTabProps) {
  const craft = useCraft(projectId, file);
  const sight = useSight(projectId, file, isShown);
  const { version, choose } = useChosen(projectId, file);
  const kept = useVersion(projectId, file, version);
  const style = dressIn(usePageProperties(), useMode());
  const scroll = useViewRef("scroll", Schema.Finite);
  const name = PosixPath.name(file.path);
  const last = craft?.versions.at(-1)?.number ?? 0;
  const { label, back, on } = placeOf(last, sight === undefined ? last : sight.version, version);
  const page = version === undefined ? sight?.page : kept.data;
  useShowing(projectId, file, version !== undefined && kept.isPlaceholderData ? undefined : (page ?? undefined));
  const problem = version === undefined ? sight?.problem : kept.error?.message;
  return (
    <div className="flex size-full min-w-0 flex-col bg-background text-sm">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border/60 ps-3 pe-2 max-md:h-12 max-md:pe-0.5 max-md:[&_button]:size-11 max-md:[&_button_svg]:size-5!">
        <Tip whenCut says={file.path}>
          <span className="min-w-0 truncate font-mono text-xs" dir="ltr">
            <span className="text-faint-foreground">{file.path.slice(0, file.path.length - name.length)}</span>
            {name}
          </span>
        </Tip>
        <span className="flex-1" />
        {last > 0 && (
          <>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="Previous version"
              title="Previous version"
              disabled={back === undefined}
              onClick={() => {
                choose(back ?? "newest");
              }}
            >
              <ChevronLeftIcon />
            </Button>
            <span role="status" className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {label}
            </span>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="Next version"
              title="Next version"
              disabled={on === undefined}
              onClick={() => {
                choose(on ?? "newest");
              }}
            >
              <ChevronRightIcon />
            </Button>
          </>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        {typeof page === "string" ? (
          <PageApart page={page} style={style} title={craft?.title ?? name} scroll={scroll} />
        ) : (
          typeof problem === "string" && (
            <p className="flex h-full items-center justify-center p-6 text-xs text-muted-foreground">{problem}</p>
          )
        )}
      </div>
      {typeof page === "string" && typeof problem === "string" && (
        <p
          role="status"
          className="shrink-0 border-t border-border/60 px-3 py-1.5 text-xs wrap-anywhere text-muted-foreground"
        >
          {problem}
        </p>
      )}
    </div>
  );
}
