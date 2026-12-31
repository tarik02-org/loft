import { asked as titleOf } from "@loft/client/requests/requests";
import type { AskOf } from "@loft/client/requests/requests";
import { useInstall } from "@loft/client/answering/useApproval";
import { factsOf, reachOf } from "@loft/client/requests/approval";
import { showHidden } from "@loft/domain/hiddenText";
import { Note } from "@loft/ui/notes";
import { Fragment } from "react";

import { RequestFrame } from "#/components/requests/RequestFrame.tsx";
import { useRequest } from "#/components/requests/useRequest.ts";
import type { CardProps } from "#/components/requests/useRequest.ts";
import { Words } from "#/components/requests/Words.tsx";

/** Leave to have something that the agent has made run as a part of Loft, for this once or for longer. */
export function InstallCard({ ask, ...card }: CardProps & { readonly ask: AskOf<"Install"> }) {
  const { of, what } = ask;
  const state = useRequest(card.request);
  const { longer, allow, why } = useInstall(card.request, ask, state);
  const migrations = of._tag === "Build" ? of.migrations : [];
  return (
    <RequestFrame
      {...card}
      state={state}
      title={titleOf(ask, [])}
      onSend={allow}
      offers={[
        { label: of._tag === "Build" ? "Run it" : "Add it", press: allow },
        ...(longer === undefined ? [] : [{ label: "For longer…", press: longer.press }]),
      ]}
      longer={longer}
      why={why}
    >
      <p>{reachOf(of, window.location.host)}</p>
      {migrations.length > 0 && (
        <Note tone="warning">
          It changes the database, and going back doesn't undo that: {showHidden(migrations.join(", "))}
        </Note>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {factsOf(of).map(([name, value]) => (
          <Fragment key={name}>
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="wrap-anywhere">{showHidden(value)}</dd>
          </Fragment>
        ))}
      </dl>
      <figure className="grid gap-1">
        <figcaption className="text-xs text-muted-foreground">In the agent's words</figcaption>
        <blockquote className="rounded-lg bg-muted/60 px-3 py-2">
          <Words of={card.request}>{what}</Words>
        </blockquote>
      </figure>
    </RequestFrame>
  );
}
