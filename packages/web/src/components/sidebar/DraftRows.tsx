import { removeThreadDraft } from "@loft/client/drafts/threadDrafts";
import type { BegunThread } from "@loft/client/drafts/threadDrafts";
import type { ProjectId } from "@loft/domain/Project";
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

import { indented, ROW } from "#/components/sidebar/rowLook.ts";

interface DraftRowsProps {
  readonly drafts: ReadonlyArray<BegunThread>;
  readonly level?: number;
  /** The project that they are drawn under; none for those at the top, whose project may be gone. */
  readonly projectId?: ProjectId;
}

/** Threads that somebody has begun, where they will be once they are sent. */
export const DraftRows = ({ drafts, level = 1, projectId }: DraftRowsProps) =>
  drafts.map((draft) => <DraftRow key={draft.id} draft={draft} level={level} projectId={projectId} />);

/** The draft that the page is of, if it is of one. */
export function useDraftHere(): string | undefined {
  const search: { readonly draft?: unknown } = useSearch({ strict: false });
  return typeof search.draft === "string" ? search.draft : undefined;
}

interface DraftRowProps {
  readonly draft: BegunThread;
  readonly level: number;
  readonly projectId: ProjectId | undefined;
}

/** What a draft is called, where it is written on, and how it goes away. */
export function useDraftRow({ draft, projectId }: Pick<DraftRowProps, "draft" | "projectId">) {
  const { id } = draft;
  const isBeside = draft.isBeside && projectId !== undefined;
  const store = useDraftStore();
  const navigate = useNavigate();
  const isHere = useDraftHere() === id;
  const title = draft.title === "" ? "Empty" : draft.title;
  const link = isBeside ? ({ to: "/projects/$projectId", params: { projectId } } as const) : ({ to: "/" } as const);
  const remove = () => {
    const takeBack = removeThreadDraft(store, id);
    if (isHere && !isBeside) {
      // What is written here next is another one.
      void navigate({ to: "/", search: {} });
    }
    showToast({ says: "Draft removed", action: { name: "Undo", onAct: takeBack } });
  };
  const entries = () => [{ label: "Remove", icon: Trash2Icon, onSelect: remove }];
  return { title, link, isBeside, isHere, remove, entries };
}

function DraftRow({ draft, level, projectId }: DraftRowProps) {
  const { id, isStarting } = draft;
  const { title, link, isBeside, isHere, remove, entries } = useDraftRow({ draft, projectId });
  return (
    <ContextMenu entries={entries} render={<div {...slides(`draft:${id}`)} className="group/row relative" />}>
      <Tip says={title} whenCut side="right">
        <Link
          {...link}
          search={{ draft: id }}
          draggable={false}
          activeOptions={{ exact: true, includeSearch: true }}
          aria-current={isHere ? "page" : undefined}
          className={cn(
            ROW,
            "py-1",
            // As the threads that it is beside.
            isBeside && "min-h-7 text-xs",
            isHere && "bg-sidebar-row-active text-sidebar-foreground",
          )}
          style={indented(level)}
        >
          {isStarting ? (
            <Spinner size="xs" className="shrink-0" />
          ) : (
            <SquarePenIcon aria-hidden className="size-3 shrink-0" />
          )}
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {!isStarting && (
            <span className="shrink-0 text-xs text-faint-foreground group-focus-within/row:opacity-0 group-hover/row:opacity-0">
              Draft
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
