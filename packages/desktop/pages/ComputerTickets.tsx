import type { ComputerTicket } from "@loft/domain/Computer";
import { Button } from "@loft/ui/button";
import { XIcon } from "lucide-react";

interface ComputerTicketsProps {
  readonly tickets: ReadonlyArray<ComputerTicket>;
  readonly onTake: (path: string) => void;
}

/** What agents read because it was dropped into a conversation. It goes by itself once that is closed. */
export const ComputerTickets = ({ tickets, onTake }: ComputerTicketsProps) =>
  tickets.length > 0 && (
    <section aria-label="Shared in threads" className="grid gap-2">
      <h2 className="text-sm font-medium">Shared in threads</h2>
      <ul className="rounded-xl border bg-card *:not-first:border-t">
        {tickets.map(({ path }) => (
          <li key={path} className="flex items-center gap-2 px-3 py-2">
            <span className="min-w-0 flex-1 font-mono text-xs break-all">{path}</span>
            <span className="text-xs text-muted-foreground">Read only</span>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={`Stop sharing ${path}`}
              title="Stop sharing"
              onClick={() => {
                onTake(path);
              }}
            >
              <XIcon />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
