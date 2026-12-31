import type { Provider } from "@loft/domain/Provider";
import { secretId } from "@loft/domain/Secret";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

import { brokenIf, ELSEWHERE, hashesOf, usesOf } from "./Found.ts";
import type { Found, Uses } from "./Found.ts";

/** Headers that providers of models are asked with. `opened` has them by the name of the provider. */
export const headersFound = (
  providers: ReadonlyArray<Provider>,
  opened: ReadonlyMap<string, Option.Option<ReadonlyArray<Redacted.Redacted>>>,
  used: Uses,
) =>
  Effect.forEach(
    providers.filter(({ headers }) => headers.length > 0),
    Effect.fnUntraced(function* ({ name, headers }) {
      const values = Option.flatten(Option.fromNullishOr(opened.get(name)));
      const id = secretId("headers", name);
      const place = { page: "apis", row: name } as const;
      const found: Found = {
        hashes: yield* hashesOf(Option.getOrElse(values, () => [])),
        secret: {
          ...ELSEWHERE,
          id,
          kind: "headers",
          name: `Headers of ${name}`,
          description: headers.join(", "),
          place,
          users: [{ kind: "Model provider", name, place, needsIt: true, holdsIt: false, problem: null }],
          uses: usesOf(used, id),
          troubles: brokenIf(Option.isNone(values)),
        },
      };
      return found;
    }),
  );
