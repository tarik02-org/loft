import { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { McpAsk } from "@loft/mcp/connect";
import { McpStoreFailed, McpUnreachable } from "@loft/mcp/McpError";
import type { McpError } from "@loft/mcp/McpError";
import { printedText } from "@loft/plugin/server/EnvironmentProvider";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Catalog } from "../catalog/Catalog.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { givenOf, hiddenIn } from "../credentials/given.ts";
import { makeEnvironmentFetch } from "../environments/environmentHttp.ts";
import { EnvironmentPorts } from "../environments/EnvironmentPorts.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { makePortFetch } from "../environments/NodePortFetch.ts";
import { maskText } from "../secrets/mask.ts";
import { McpInside } from "./McpInside.ts";

/** In characters, of what a program printed last beside its answers. */
const LAST_WORDS = 500;
const KEPT_WORDS = 8000;
/** Without the lines of a stack, which would leave no room for what went wrong. */
const lastWords = (printed: string): string =>
  Excerpt.end(Excerpt.line(printed.replace(/^\s+at .*$/gmu, "")), LAST_WORDS);
const REDIRECTS = new Set([301, 302, 307, 308]);

const LONGEST_LINE = 200;
/** Finds the lines that are no messages: whoever writes a server looks for these, and the protocol passes over them. */
const makePassedOver = (tell: (line: string) => void) => {
  const decoder = new TextDecoder();
  let [start, isWithin] = ["", false];
  return (bytes: Uint8Array): void => {
    const [first = "", ...others] = decoder.decode(bytes, { stream: true }).split("\n");
    const say = (line: string) => {
      if (line.trim() !== "" && !line.trimStart().startsWith("{")) {
        tell(Excerpt.start(line.trimEnd(), LONGEST_LINE));
      }
    };
    // Of a long line its beginning is enough.
    start = isWithin && start.length > LONGEST_LINE ? start : start + first;
    isWithin = true;
    for (const next of others) {
      say(start);
      start = next;
    }
  };
};

const isUnavailable = Schema.is(EnvironmentUnavailable);
const network = (detail: string) => new McpUnreachable({ reason: "Network", detail });

const unavailable = ({ environment, reason, detail }: EnvironmentUnavailable) =>
  reason === "Asleep" || reason === "Waking"
    ? new McpUnreachable({ reason: "Asleep", detail: `${environment} is asleep` })
    : network(`${environment} is unavailable: ${detail}`);

export const makeMcpInside = Effect.fn("makeMcpInside")(function* () {
  const catalog = yield* Catalog;
  const ports = yield* EnvironmentPorts;
  const programs = yield* EnvironmentPrograms;
  const credentials = yield* Credentials;
  const uses = yield* CredentialUses;
  const open = yield* makeEnvironmentFetch;

  const environmentWith = (id: EnvironmentId) =>
    Effect.catchTag(catalog.environment(id), "NotFound", () => network("its environment was removed"));

  return McpInside.of({
    asking: Effect.fn("McpInside.asking")(function* ({ environmentId, url }) {
      const environment = yield* environmentWith(environmentId);
      const { origin: own, protocol } = new URL(url);
      // A dev server has a certificate of its own making, and what asks by HTTP there takes none of these. The way leads
      // over Loft's own connection to that machine, so nothing more would be proven by one.
      const machine =
        protocol === "https:"
          ? yield* makePortFetch((port) => ports.connect(environment, port))
          : yield* Effect.catchTag(open(environment), "EnvironmentUnavailable", unavailable);
      const once: McpAsk = (at, init) =>
        Effect.tryPromise({
          try: () => machine.fetch(at, { ...init, redirect: "manual" }),
          catch: (error) => {
            const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
            return isUnavailable(cause) ? unavailable(cause) : network(ErrorText.of(cause));
          },
        }).pipe(
          // Whoever has given up says so itself.
          Effect.catchTag("McpUnreachable", (error) =>
            init?.signal?.aborted === true ? Effect.never : Effect.fail(error),
          ),
        );
      const ask: McpAsk = Effect.fnUntraced(function* (at, init): Effect.fn.Return<Response, McpError> {
        const response = yield* once(at, init);
        const location = REDIRECTS.has(response.status) ? response.headers.get("location") : null;
        if (location === null) {
          return response;
        }
        yield* Effect.promise(() => response.body?.cancel() ?? Promise.resolve());
        // Many have their path with a slash at its end. Another address there may be anybody's.
        const next = new URL(location, at);
        return next.origin === own ? yield* once(next, init) : yield* network(`it leads to ${next.origin}`);
      });
      return ask;
    }),
    program: (
      name,
      { environmentId, command, folder: own, variables, credentials: wanted },
      { threadId, folder, log: openLog },
    ) =>
      Effect.fn("McpInside.program")(function* (output) {
        const environment = yield* environmentWith(environmentId);
        const values = yield* Effect.forEach(
          Object.entries(wanted),
          Effect.fnUntraced(function* ([variable, ref]) {
            const value = yield* Effect.catchTag(
              credentials.current(ref),
              ["NotFound", "StoreUnavailable", "NoToken"],
              ({ message }) => new McpStoreFailed({ detail: message }),
            );
            yield* uses.record(ref, { by: "mcpServer", at: name, threadId });
            return { name: variable, ref, value };
          }),
        );
        const given = givenOf(values);
        const cwd = own ?? folder;
        const printed = printedText({ most: KEPT_WORDS, from: "end" });
        const log = yield* openLog?.(environment, given.hidden) ?? Effect.undefined;
        log?.say(`runs ${command}`);
        const passedOver = makePassedOver((line) => {
          log?.say(`this came on stdout, where only messages belong: ${line}`);
        });
        const program = yield* programs
          .openCommand(
            environment,
            {
              command,
              ...(cwd === undefined ? {} : { cwd }),
              env: { ...variables, ...Record.map(given.env, Redacted.value) },
            },
            {
              stdout: (bytes) => {
                output(bytes);
                passedOver(bytes);
              },
              stderr: (bytes) => {
                printed.take(bytes);
                log?.take(bytes);
              },
            },
          )
          .pipe(Effect.catchTag("EnvironmentUnavailable", unavailable));
        return {
          write: program.write,
          ended: Effect.match(program.exited, {
            onFailure: (error) => unavailable(error).detail,
            onSuccess: (exitCode) => {
              log?.say(`it ended with exit code ${exitCode}`);
              log?.ended(exitCode);
              const said = lastWords(maskText(hiddenIn(given), printed.whole().text));
              return `it ended with exit code ${exitCode}${said === "" ? "" : `, and said last: ${said}`}`;
            },
          }),
        };
      }),
  });
});

export const McpInsideLive = Layer.effect(McpInside, makeMcpInside());
