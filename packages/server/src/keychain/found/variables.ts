import type { Provider } from "@loft/domain/Provider";
import { secretId } from "@loft/domain/Secret";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

import { ELSEWHERE, hashesOf, usesOf } from "./Found.ts";
import type { Found, Uses } from "./Found.ts";

/** Those that have secrets, beside the keys of providers. */
const OTHERS = [
  { variable: "LOFT_DATABASE_URL", what: "How the server reaches its database" },
  ...["", "_LOGS", "_TRACES", "_METRICS"].map((signal) => ({
    variable: `OTEL_EXPORTER_OTLP${signal}_HEADERS`,
    what: "Sent to the collector of logs, traces and metrics",
  })),
];

interface Variable {
  readonly variable: string;
  readonly what: string;
  /** Of a provider of models. */
  readonly key: Redacted.Redacted | undefined;
}

/** What the server was started with, which does not change until it is started again. */
export const variablesSet = Effect.fnUntraced(function* (
  keys: ReadonlyArray<{ readonly variable: string; readonly key: Redacted.Redacted }>,
) {
  const others = yield* Effect.forEach(OTHERS, ({ variable, what }) =>
    Effect.map(Config.option(Config.Redacted(variable)), (found): ReadonlyArray<Variable> =>
      Option.isNone(found) ? [] : [{ variable, what, key: undefined }],
    ),
  );
  return [...keys.map((one): Variable => ({ ...one, what: "The key of a model provider" })), ...others.flat()];
});

export const variablesFound = (variables: ReadonlyArray<Variable>, providers: ReadonlyArray<Provider>, used: Uses) =>
  Effect.forEach(
    variables,
    Effect.fnUntraced(function* ({ variable, key, what }) {
      const id = secretId("variable", variable);
      const using = providers.filter((provider) => provider.variable === variable);
      const found: Found = {
        hashes: key === undefined ? [] : yield* hashesOf([key]),
        secret: {
          ...ELSEWHERE,
          id,
          kind: "variable",
          name: variable,
          description: `${what}. Change it where the server is started`,
          place: null,
          users: using.map(({ name }) => ({
            kind: "Model provider",
            name,
            place: { page: "apis", row: name },
            needsIt: true,
            holdsIt: false,
            problem: null,
          })),
          uses: key === undefined ? null : usesOf(used, id),
          troubles:
            key !== undefined && using.length === 0
              ? [{ kind: "unused", text: "Not used, because a provider in the settings has the same name." }]
              : [],
        },
      };
      return found;
    }),
  );
