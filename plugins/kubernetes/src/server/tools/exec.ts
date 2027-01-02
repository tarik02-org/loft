import * as Tool from "@loft/engine/Tool";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Plural from "@loft/utils/Plural";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as CommandLine from "effect/process/CommandLine";

import { refusal } from "../api/refusal.ts";
import { chainOf, makeReading } from "../chain.ts";
import type { Reached } from "../Clusters.ts";
import { execute } from "../exec.ts";
import type { Exec } from "../exec.ts";
import { meant } from "../finding.ts";
import type { Meant } from "../finding.ts";
import { healthOf } from "../health.ts";
import { containerOf } from "../logs.ts";
import { nameOf, refOfObject } from "../object.ts";
import type { KubeObject } from "../object.ts";
import { makePlans } from "../plans.ts";
import { podsOf } from "../pods.ts";
import { makePrinted } from "../printed.ts";
import type { Printed } from "../printed.ts";
import { action, marked, MOST_SHOWN, One, RARE, targetOf } from "./kit.ts";
import type { Kit } from "./kit.ts";

const USUAL_SECONDS = 120;
const MOST_SECONDS = 3600;
/** Of what a command prints, so much is kept of each stream while it runs. The agent gets less of it. */
const KEPT = 200_000;
const SHOWN = 24_000;

const EXEC = action("exec", "run a command in *", "command");

const Ran = Schema.Struct({
  pod: Schema.String,
  container: Schema.String,
  exitCode: Schema.Int,
  stdout: Schema.String,
  stderr: Schema.String,
});

/** What the person reads is what runs: each argument is quoted where a shell would take it for something else. */
const written = (command: ReadonlyArray<string>) =>
  Result.match(CommandLine.join(command), {
    onFailure: ({ message }) => Effect.fail(refusal("Invalid", message)),
    onSuccess: (text) =>
      text.length > MOST_SHOWN
        ? Effect.fail(refusal("Invalid", "The command is too long for the person to look at. Run a shorter one."))
        : Effect.succeed(text),
  });

/** One that is ready: always the same while nothing changes, as the person is asked about that very one. */
const chosenAmong = Effect.fnUntraced(function* (name: string, pods: ReadonlyArray<KubeObject>) {
  const now = yield* Clock.currentTimeMillis;
  const [pod] = pods
    .filter((one) => pods.length === 1 || healthOf(one, now)._tag === "Ready")
    .toSorted((one, other) => one.head.name.localeCompare(other.head.name));
  return (
    pod ?? (yield* refusal("Invalid", `${name} has no pod that is ready. Name a pod to run it there all the same.`))
  );
});

const planned = Effect.fnUntraced(function* (
  reached: Reached,
  input: Meant & { readonly container?: string | undefined; readonly command: ReadonlyArray<string> },
) {
  const ref = yield* meant(reached, input);
  const pod = yield* chosenAmong(nameOf(ref), yield* podsOf(reached, yield* reached.api.get(ref)));
  const { container } = yield* containerOf(pod, input.container);
  const above = yield* chainOf(makeReading(reached), pod, yield* Clock.currentTimeMillis);
  const exec: Exec = { pod: refOfObject(pod), container, command: input.command };
  // Pods come and go, so permissions speak of what makes them.
  return { exec, maker: above.findLast(({ source }) => source === undefined)?.named ?? exec.pod };
});

/** The end of a stream, with a word on what is missing. */
const endOf = (printed: Printed): string => {
  printed.end();
  const { text, length } = printed.read();
  return TerminalText.tail(text, "", { characters: SHOWN, of: length }).trimEnd();
};

/** Runs a command in a container. */
export const makeExec = (kit: Kit) => {
  const plans = makePlans<Exec>();
  return PluginTool.make({
    name: "exec",
    category: "dangerous",
    mayBeUsual: true,
    description:
      "Runs one command in a container, without a shell, a terminal or anybody who types. Answers what it printed and its exit code. It can print Secrets: don't have it do so.",
    rareFor: RARE,
    input: Schema.Struct({
      ...One,
      container: Schema.optionalKey(Schema.NonEmptyString),
      command: Schema.NonEmptyArray(Schema.String).annotate({
        description: '`["ls", "-l", "/data"]`. For a pipe: `["sh", "-c", "…"]`.',
      }),
      seconds: Schema.optionalKey(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MOST_SECONDS })).annotate({
          description: `How long to wait for it: ${USUAL_SECONDS}, at most ${MOST_SECONDS}.`,
        }),
      ),
    }),
    output: Ran,
    leavable: true,
    asks: {
      action: EXEC,
      mayBeForOthers: true,
      of: ({ cluster, ...input }, asking) =>
        kit.on(
          cluster,
          Effect.fnUntraced(function* (reached) {
            const { exec, maker } = yield* planned(reached, input);
            const detail = yield* written(exec.command);
            yield* plans.keep(asking, exec);
            return [
              {
                target: targetOf(reached, maker).target,
                // A static pod is made by its node, which is in no namespace. The command runs in that of the pod.
                group: targetOf(reached, exec.pod).group,
                about: `In the pod ${exec.pod.name}, container ${exec.container}`,
                detail,
              },
            ];
          }),
        ),
    },
    run: ({ cluster, seconds = USUAL_SECONDS }, call) =>
      Effect.flatMap(plans.take(call), (exec) =>
        kit.on(
          cluster,
          Effect.fnUntraced(function* ({ api }) {
            const { pod, container } = exec;
            const [out, err] = [makePrinted(KEPT, call.output), makePrinted(KEPT, call.output)];
            const ended = yield* execute(api, exec, { stdout: out.push, stderr: err.push }).pipe(
              Effect.timeoutOption(Duration.seconds(seconds)),
            );
            const [stdout, stderr] = [endOf(out), endOf(err)];
            const printed = [stdout, ...(stderr === "" ? [] : ["--- stderr", stderr])].join("\n").trim();
            const said =
              printed === "" ? "It printed nothing." : marked(`What the command printed in ${pod.name}`, printed);
            if (Option.isNone(ended)) {
              return yield* Tool.failed(
                `It has not ended within ${Plural.count(seconds, "second")}, and may still run there.\n${said}`,
              );
            }
            const exitCode = ended.value;
            return {
              value: { pod: pod.name, container, exitCode, stdout, stderr },
              text: `${said}\nExit code ${exitCode}`,
              exitCode,
            };
          }),
        ),
      ),
  });
};
