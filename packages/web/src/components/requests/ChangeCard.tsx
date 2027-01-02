import { asked as titleOf } from "@loft/client/requests/requests";
import type { AskOf } from "@loft/client/requests/requests";
import { showHidden } from "@loft/domain/hiddenText";
import { sourceName } from "@loft/domain/Settings";

import { AgentsWords } from "#/components/requests/AgentsWords.tsx";
import { placePicked, PlacePicked } from "#/components/requests/PlacePicked.tsx";
import { RequestFrame } from "#/components/requests/RequestFrame.tsx";
import { useRequest } from "#/components/requests/useRequest.ts";
import type { CardProps } from "#/components/requests/useRequest.ts";

/** A change that an agent proposes: what there is, what would be in its place, and where. Only the person makes it. */
export function ChangeCard({ ask, ...card }: CardProps & { readonly ask: AskOf<"Change"> }) {
  const { of, why } = ask;
  const state = useRequest(card.request);
  const { at, value, source } = placePicked(ask, state);
  const press = () => {
    state.send({ _tag: "Changed", at });
  };
  return (
    <RequestFrame {...card} state={state} title={titleOf(ask, [])} onSend={press} offers={[{ label: "Change", press }]}>
      {of.description !== undefined && <p className="text-muted-foreground">{of.description}</p>}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">Now</dt>
        <dd className="wrap-anywhere">
          {showHidden(value)}
          <span className="text-muted-foreground">
            {source === null ? " · default" : ` · from ${showHidden(sourceName(source))}`}
          </span>
        </dd>
        <dt className="text-muted-foreground">New</dt>
        <dd className="font-medium wrap-anywhere">{showHidden(of.value)}</dd>
        <dt className="text-muted-foreground">Where</dt>
        <dd className="min-w-0 wrap-anywhere">
          <PlacePicked ask={ask} state={state} />
        </dd>
      </dl>
      <AgentsWords of={card.request}>{why}</AgentsWords>
    </RequestFrame>
  );
}
