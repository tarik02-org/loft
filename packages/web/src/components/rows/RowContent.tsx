import type { ThreadId } from "@loft/domain/Thread";
import { cn } from "@loft/ui/utils";
import { FolderIcon } from "lucide-react";
import { Fragment } from "react";
import type { ReactNode } from "react";

import { ThreadName } from "#/components/projects/ThreadName.tsx";

import { LINES, itemId } from "./model.ts";
import type { Layout, Surface } from "./model.ts";

interface Content {
  readonly layout: Layout;
  readonly surface: Surface;
  readonly title: string;
  readonly speaksFor?: ThreadId | undefined;
  readonly isProject?: boolean;
  readonly isPressing?: boolean;
  readonly status?: ReactNode;
  readonly time?: string | undefined;
  readonly outcome?: ReactNode;
  readonly pullRequest?: ReactNode;
  readonly environment?: (compact: boolean) => ReactNode;
  readonly threads?: number;
  readonly subagents?: number;
  readonly model?: ReactNode;
  readonly zone?: ReactNode;
}

export function RowContent(props: Content) {
  const { layout, surface, title, isProject, isPressing, threads = 0, subagents = 0 } = props;
  const mobile = surface === "mobile";
  const detail = mobile ? "text-sm" : "text-xs";

  const slots = {
    status: props.status,
    spacer: <span className="flex-1" />,

    time: props.time !== undefined && (
      <span
        className={cn(
          detail,
          "shrink-0 text-faint-foreground tabular-nums",
          !mobile && layout.top.at(-1) === "time" && "group-focus-within/row:opacity-0 group-hover/row:opacity-0",
        )}
      >
        {props.time}
      </span>
    ),

    outcome: props.outcome,
    threads: threads > 1 && <span className="min-w-0 truncate">{threads} threads</span>,
    subagents: subagents > 0 && (
      <span className="min-w-0 truncate">
        {subagents} {subagents === 1 ? "subagent" : "subagents"}
      </span>
    ),

    model: props.model,
    zone: props.zone,
    pullRequest: props.pullRequest,
  };

  return (
    <span className="group/details min-w-0 flex-1 overflow-hidden">
      {layout.hidden.some((item) => itemId(item) === "title") && <span className="sr-only">{title}</span>}

      {LINES.map((line) => {
        const tokens = layout[line];
        const heading = tokens.some((token) => itemId(token) === "title");

        return (
          tokens.length > 0 && (
            <span
              key={line}
              className={cn(
                "flex min-w-0 items-center gap-1.5 overflow-hidden",
                !heading &&
                  layout.top[0] === "status" &&
                  layout.top.some((item) => itemId(item) === "title") &&
                  "ps-5.5",
                layout.keep && "min-h-lh",
                heading ? mobile && "text-base leading-6" : [detail, "text-faint-foreground"],
              )}
            >
              {tokens.map((token, index) => {
                const id = itemId(token);

                return (
                  <Fragment key={id === "spacer" ? index : id}>
                    {id === "title" ? (
                      <>
                        {isProject && (
                          <FolderIcon aria-label="Project" className="size-3.5 shrink-0 text-faint-foreground" />
                        )}

                        <ThreadName
                          of={props.speaksFor}
                          className={cn(
                            "min-w-0",
                            token === "title:wrap" ? "wrap-anywhere whitespace-normal" : "truncate",
                            isPressing && "font-medium",
                            mobile && isPressing && "text-foreground",
                          )}
                        >
                          {title}
                        </ThreadName>
                      </>
                    ) : id === "environment" ? (
                      props.environment?.(token === "environment:compact")
                    ) : (
                      slots[id]
                    )}
                  </Fragment>
                );
              })}
            </span>
          )
        );
      })}
    </span>
  );
}
