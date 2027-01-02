import type { Request } from "@loft/domain/Request";

import { Words } from "#/components/requests/Words.tsx";

/** What an agent says for what it asks, set off from what Loft says. */
export const AgentsWords = ({ of, children }: { readonly of: Request; readonly children: string }) => (
  <figure className="grid gap-1">
    <figcaption className="text-xs text-muted-foreground">In the agent's words</figcaption>
    <blockquote className="rounded-lg bg-muted/60 px-3 py-2">
      <Words of={of}>{children}</Words>
    </blockquote>
  </figure>
);
