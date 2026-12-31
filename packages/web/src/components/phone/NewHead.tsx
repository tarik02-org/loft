import { useThreadDrafts } from "@loft/client/drafts/useThreadDrafts";
import { MenuButton } from "@loft/ui/ContextMenu";
import { Button } from "@loft/ui/button";
import { useNavigate } from "@tanstack/react-router";

/** Over a new thread on a phone: the others that were begun, and not sent. */
export function NewHead({ draft }: { readonly draft: string }) {
  const navigate = useNavigate();
  const others = useThreadDrafts(({ id, isBeside }) => id !== draft && !isBeside);
  return (
    <header className="flex cramped:hidden h-(--strip-height) shrink-0 items-center justify-end pe-2">
      {others.length > 0 && (
        <MenuButton
          entries={others.map(({ id, title }) => ({
            label: title === "" ? "Empty" : title,
            onSelect: () => {
              void navigate({ to: "/", search: { draft: id }, replace: true });
            },
          }))}
          render={<Button variant="ghost-muted" className="h-11 text-base" />}
        >
          Drafts <span className="tabular-nums">{others.length}</span>
        </MenuButton>
      )}
    </header>
  );
}
