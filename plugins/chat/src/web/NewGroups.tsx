import { Button } from "@loft/ui/button";
import { Note, Problem } from "@loft/ui/notes";

import { useListen } from "../client/chat.ts";
import { VALUES } from "../client/ruleWords.ts";
import type { ShownConnection } from "../contract/Chat.ts";
import { SHOWN_HERE } from "@loft/plugin/client/change";

const ANSWERS = ["me", "everybody"] as const;

/** Asks whom the bot listens to in groups into which somebody has brought it. */
export function NewGroups({ connection: { id, newGroups } }: { readonly connection: ShownConnection }) {
  const listen = useListen(id);
  return (
    <div className="grid gap-1.5">
      {newGroups.map(({ place, name }) => (
        <Note key={place} tone="warning">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>The bot was added to “{name}”. Who should it listen to there?</span>
            <span className="flex gap-1.5">
              {ANSWERS.map((to) => (
                <Button
                  key={to}
                  size="xs"
                  variant="outline"
                  disabled={listen.isPending}
                  onClick={() => {
                    listen.mutate({ place, to }, { failed: SHOWN_HERE });
                  }}
                >
                  {VALUES.listensTo[to]}
                </Button>
              ))}
            </span>
          </span>
        </Note>
      ))}
      <Problem error={listen.error} />
    </div>
  );
}
