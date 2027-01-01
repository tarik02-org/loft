import type { BegunThread } from "@loft/client/drafts/threadDrafts";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { slides } from "@loft/ui/Slides";

import { cardOfProject, cardOfThread } from "#/components/cards/PhoneCard.tsx";
import { PhoneRow, ShortRow } from "#/components/phone/ThreadRow.tsx";
import { useDoings } from "#/components/phone/useDoings.ts";
import type { BranchRowProps, FoldRowProps } from "#/components/sidebar/BranchRows.tsx";
import { useDraftRow } from "#/components/sidebar/DraftRows.tsx";

/** What unfolds, with how many there are in it. */
export function FoldRow({ name, title, count, isOpen, onToggle }: FoldRowProps) {
  return (
    <div {...slides(name)} className="flex items-center">
      <button
        type="button"
        aria-expanded={isOpen}
        className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-2 text-start text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent"
        onClick={onToggle}
      >
        <span className="flex w-4.5 shrink-0 justify-center text-muted-foreground">
          <FoldChevron isOpen={isOpen} className="size-4" />
        </span>
        <span className="min-w-0 truncate">{title}</span>
        <span className="ms-auto text-sm font-normal text-faint-foreground tabular-nums">{count}</span>
      </button>
    </div>
  );
}

export function PhoneDraftRow({ draft }: { readonly draft: BegunThread }) {
  const { title, link, entries, mark, state } = useDraftRow(draft, "mobile");
  return (
    <PhoneRow name={`draft:${draft.id}`} title={title} to={link} entries={entries}>
      <ShortRow title={title} mark={mark} below={state} />
    </PhoneRow>
  );
}

export function PhoneBranchRow({ branch, now, above, row, alone, canFold, children }: BranchRowProps) {
  const doings = useDoings(branch, now);
  const isAbove = alone !== undefined && above?.has(alone.id) === true && !canFold;
  return (
    <>
      {!isAbove && (
        <PhoneRow
          {...row}
          {...doings}
          card={alone === undefined ? cardOfProject(branch.project) : cardOfThread(alone)}
        />
      )}
      {children}
    </>
  );
}
