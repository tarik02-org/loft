import { readSite, siteProblem } from "@loft/domain/Site";
import type { Site } from "@loft/domain/Site";
import { siteName } from "@loft/domain/siteWords";
import * as Tool from "@loft/engine/Tool";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

/** The sites that an agent gives a login, or those that it has. */
export const sitesFrom = Effect.fnUntraced(function* (
  { sites: given }: { readonly sites?: ReadonlyArray<string> },
  username: string | undefined,
  usual?: ReadonlyArray<Site>,
): Effect.fn.Return<ReadonlyArray<Site> | undefined, Tool.ToolFailure> {
  if (username === undefined) {
    return given === undefined ? undefined : yield* Tool.failed("Only a login has `sites`: give its `username` too.");
  }
  if (given === undefined) {
    return usual;
  }
  const read = yield* Effect.forEach(given, (text) => {
    const address = readSite(text);
    return address === undefined
      ? Tool.failed(`${text}: ${siteProblem(text)}.`)
      : Effect.succeed({ _tag: "Web", address } as const);
  });
  return Arr.dedupe(read);
});

/** For the card of the person. */
export const sitesSaid = (sites: ReadonlyArray<Site>, environments: Parameters<typeof siteName>[1]): string =>
  sites.map((site) => siteName(site, environments)).join(", ");
