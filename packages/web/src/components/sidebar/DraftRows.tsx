import { removeThreadDraft } from "@loft/client/drafts/threadDrafts";
import type { BegunThread } from "@loft/client/drafts/threadDrafts";
import { useDraftStore } from "@loft/plugin/client/drafts";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { slides } from "@loft/ui/Slides";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { Spinner } from "@loft/ui/spinner";
import { showToast } from "@loft/ui/toasts";
import { cn } from "@loft/ui/utils";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { SquarePenIcon, Trash2Icon, XIcon } from "lucide-react";

import type { Surface } from "#/components/rows/layout.ts";
import { indented, ROW } from "#/components/sidebar/rowLook.ts";

/** The draft that the page is of, if it is of one. */
export function useDraftHere(): string | undefined {
  const search: { readonly draft?: unknown } = useSearch({ strict: false });
  return typeof search.draft === "string" ? search.draft : undefined;
}

interface DraftRowProps {
  readonly draft: BegunThread;
  readonly level?: number;
}

/** What a draft is called, where it is written on, and how it goes away. */
export function useDraftRow(draft: BegunThread, surface: Surface | "project") {
  const { id, isStarting } = draft;
  const inProject = surface === "project";
  const store = useDraftStore();
  const navigate = useNavigate();
  const isHere = useDraftHere() === id;
  const title = draft.title === "" ? "Empty" : draft.title;
  const link = { to: "/", search: { draft: id } } as const;
  const state = isStarting && !inProject ? "Starting" : "Draft";
  const mark = inProject ? null : isStarting ? (
    <Spinner size={surface === "mobile" ? "sm" : "xs"} className={surface === "mobile" ? undefined : "shrink-0"} />
  ) : (
    <SquarePenIcon aria-hidden className={surface === "mobile" ? "size-3.5" : "size-3 shrink-0"} />
  );
  const remove = () => {
    const takeBack = removeThreadDraft(store, id);
    if (isHere && !inProject) {
      // What is written here next is another one.
      void navigate({ to: "/", search: {} });
    }
    showToast({ says: "Draft removed", action: { name: "Undo", onAct: takeBack } });
  };
  const entries = () => [{ label: "Remove", icon: Trash2Icon, onSelect: remove }];
  return { title, link, state, mark, isHere, remove, entries };
}

export function DraftRow({ draft, level = 1 }: DraftRowProps) {
  const { id, isStarting } = draft;
  const { title, link, state, mark, isHere, remove, entries } = useDraftRow(draft, "desktop");
  return (
    <ContextMenu entries={entries} render={<div {...slides(`draft:${id}`)} className="group/row relative" />}>
      <Tip says={title} whenCut side="right">
        <Link
          {...link}
          draggable={false}
          activeOptions={{ exact: true, includeSearch: true }}
          aria-current={isHere ? "page" : undefined}
          className={cn(ROW, "py-1", isHere && "bg-sidebar-row-active text-sidebar-foreground")}
          style={indented(level)}
        >
          {mark}
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {!isStarting && (
            <span className="shrink-0 text-xs text-faint-foreground group-focus-within/row:opacity-0 group-hover/row:opacity-0">
              {state}
            </span>
          )}
        </Link>
      </Tip>
      {!isStarting && (
        <div className="absolute inset-y-0 end-1 flex items-center opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
          <Button size="icon-xs" variant="ghost-muted" aria-label={`Remove the draft: ${title}`} onClick={remove}>
            <XIcon />
          </Button>
        </div>
      )}
    </ContextMenu>
  );
}
