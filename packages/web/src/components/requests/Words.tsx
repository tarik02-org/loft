import type { Request } from "@loft/domain/Request";
import { showHidden } from "@loft/domain/hiddenText";
import { useViewSet } from "@loft/plugin/client/view";
import { Collapsible } from "@loft/ui/Collapsible";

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
