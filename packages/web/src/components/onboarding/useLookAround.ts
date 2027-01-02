import { useShortcuts } from "@loft/client/commands/context";
import { useCommands } from "@loft/client/commands/offers";
import { knownNow } from "@loft/client/queries/together";
import { useFork } from "@loft/plugin/client/effects";
import { isPhoneNow } from "@loft/ui/useIsPhone";
import { useRouter } from "@tanstack/react-router";
import type { RouterHistory } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { useEffectEvent } from "react";

import { canDo, isShown, turn } from "#/components/onboarding/commands.ts";
import { PHONE_STOPS, wideStops } from "#/components/onboarding/lookStops.ts";
import { begin, useBegun, useProgress } from "#/components/onboarding/progress.ts";
import { runTour, until } from "#/components/onboarding/tour.ts";
import { THREADS_PAGE } from "#/components/phone/wayBack.ts";
import { docks } from "#/dock/docks.ts";

const PAGE_COMES_WITHIN = "10 seconds";

/** The page to look around on. To open a thread that nobody has read yet would count it as read. */
function pageToShow(): string {
  const thread = knownNow().threads.findLast(({ parent, unread }) => parent === null && !unread);
  return isPhoneNow() ? THREADS_PAGE : thread === undefined ? "/" : `/threads/${thread.id}`;
}

interface LookingAround {
  readonly history: RouterHistory;
  readonly searchKey: string | undefined;
}

/** Shows what is where in Loft. Once it is over, however it ends, all is as it was before. */
const lookAround = Effect.fn("lookAround")(function* ({ history, searchKey }: LookingAround) {
  const { href } = history.location;
  if (!canDo("files.toggle") || isPhoneNow()) {
    history.push(pageToShow());
    const isThere = () => canDo("files.toggle") === history.location.pathname.startsWith("/threads/");
    yield* Effect.timeoutOption(until(isThere), PAGE_COMES_WITHIN);
  }

  const { pathname } = history.location;
  const project = docks.store.getState().shown;
  const [hasSidebar, hasFiles] = [isShown("sidebar.toggle"), isShown("files.toggle")];
  const putBack = Effect.gen(function* () {
    yield* turn("sidebar.toggle", hasSidebar);
    // The person may have gone on from there. With a tab in front that is no thread, the address is that of the project.
    const at = history.location;
    if (
      docks.store.getState().shown === project &&
      (at.pathname === pathname || at.pathname.startsWith("/projects/"))
    ) {
      yield* turn("files.toggle", hasFiles);
      if (at.href !== href) {
        history.replace(href);
      }
    }
  });

  const stops = isPhoneNow() ? PHONE_STOPS : wideStops({ hasTabs: canDo("files.toggle"), hasFiles, searchKey });
  yield* Effect.ensuring(runTour({ stops: () => stops }), putBack);
});

/** Has it begin from the menu, from the list of commands, or as it is offered after the setup, which is once. */
export function useLookAround(): void {
  const [progress, keep] = useProgress();
  const from = useBegun();
  const { history } = useRouter();
  const { labelOf } = useShortcuts();
  const searchKey = labelOf("search.open");
  const isBegun = from === "look";

  const takeOffer = useEffectEvent(() => {
    if (progress === "look") {
      keep("done");
    }
  });
  useFork(() => {
    if (!isBegun) {
      return undefined;
    }
    takeOffer();
    return Effect.map(lookAround({ history, searchKey }), () => {
      begin(undefined);
    });
  }, [isBegun, history, searchKey]);

  useCommands({
    "tour.look":
      from === undefined
        ? () => {
            begin("look");
          }
        : undefined,
  });
}
