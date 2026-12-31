import { useAwayKind } from "@loft/client/connection/connection";
import { connected } from "@loft/client/connection/rpc";
import { isServerAway } from "@loft/plugin/client/ask";
import { useFork } from "@loft/plugin/client/effects";
import { Trouble } from "@loft/ui/Trouble";
import type { TroubleAction, TroubleKind } from "@loft/ui/Trouble";
import { isMissingPart, whyMissing } from "@loft/ui/missingPart";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { useEffectEvent } from "react";

import { detailsHere, reload } from "#/components/frame/AppTrouble.tsx";

/** A page that could not be shown, in its place or in that of the whole app. */
export function PageTrouble({ error, reset, isPage = false }: ErrorComponentProps & { readonly isPage?: boolean }) {
  const queries = useQueryErrorResetBoundary();
  const navigate = useNavigate();
  const retry = () => {
    // Without it, what could not be read is not asked for again.
    queries.reset();
    reset();
  };
  const isAway = isServerAway(error);
  const awayKind = useAwayKind();
  const comeBack = useEffectEvent(retry);
  useFork(
    () =>
      isAway
        ? Effect.andThen(
            connected.await,
            Effect.sync(() => {
              comeBack();
            }),
          )
        : undefined,
    [isAway],
  );
  if (isAway) {
    return <Trouble isPage={isPage} kind={awayKind} actions={[{ name: "Try again", onAct: retry }]} />;
  }
  const isMissing = isMissingPart(error);
  const goHome = () => {
    void navigate({ to: "/", search: {} }).then(retry);
  };
  return (
    <Trouble
      isPage={isPage}
      {...(isMissing ? whyMissing() : { kind: "broken" })}
      actions={[
        ...(isMissing ? [] : [{ name: "Try again", onAct: retry }]),
        { name: "Reload", onAct: reload },
        { name: "Home", onAct: goHome },
      ]}
      details={detailsHere(error)}
    />
  );
}

const NO_ACTIONS: ReadonlyArray<TroubleAction> = [];
/** An address that leads to nothing, or to nothing any more. */
export function Missing({
  kind = "missing",
  says,
  actions = NO_ACTIONS,
}: {
  /** Another one where nobody knows, as there is no connection. */
  readonly kind?: TroubleKind;
  readonly says?: string;
  /** What can be done beside leaving. */
  readonly actions?: ReadonlyArray<TroubleAction>;
}) {
  const navigate = useNavigate();
  return (
    <Trouble
      kind={kind}
      says={says}
      actions={[
        ...actions,
        {
          name: "Home",
          onAct: () => {
            void navigate({ to: "/", search: {} });
          },
        },
      ]}
    />
  );
}
