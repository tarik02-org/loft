import { Button } from "@loft/ui/button";

import { useIsThere, useOtherDraft } from "../client/view.tsx";

/** What a person can do about another draft. */
export const OtherDraftActions = ({
  change,
  discard,
}: Pick<ReturnType<typeof useOtherDraft>, "change" | "discard">) => (
  <>
    <Button size="xs" variant="outline" onClick={change}>
      Switch
    </Button>
    <Button size="xs" variant="ghost-muted" onClick={discard}>
      Discard
    </Button>
  </>
);

export const OTHER_DRAFT = "Another draft exists";

/** A line above a field of `useDraft`, for as long as the same was written elsewhere too. */
export function OtherDraft({ names }: { readonly names: ReadonlyArray<string> }) {
  const other = useOtherDraft(names);
  return (
    useIsThere(other) && (
      <div role="status" className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        <span className="me-1">{OTHER_DRAFT}</span>
        <OtherDraftActions {...other} />
      </div>
    )
  );
}
