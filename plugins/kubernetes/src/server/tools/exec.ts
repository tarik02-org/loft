import * as Tool from "@loft/engine/Tool";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Excerpt from "@loft/utils/Excerpt";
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
import { RARE } from "./changing.ts";
import { action, fromCluster, MOST_SHOWN, One } from "./kit.ts";
import type { Kit } from "./kit.ts";

const USUAL_SECONDS = 120;
const MOST_SECONDS = 3600;
/** Of what a command prints, so much is kept of each stream while it runs. The agent gets less of it. */
const KEPT = 200_000;
const SHOWN = 24_000;

/** Keeps the end of what a stream prints, and hands out all of it as it comes. */
const printing = (output: (text: string) => void) => {
  const lines = TerminalText.make();
  const printed = { text: "", length: 0 };
  const print = (text: string) => {
    printed.text = Excerpt.clipEnd(printed.text + text, KEPT);
    printed.length += text.length;
    output(text);
  };
  return {
    take: (bytes: Uint8Array) => {
      print(lines.push(bytes));
    },
    end: () => {
      print(lines.end());
      return TerminalText.tail(printed.text, "", { characters: SHOWN, of: printed.length }).trimEnd();
    },
  };
};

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
  const links = yield* chainOf(makeReading(reached), pod, yield* Clock.currentTimeMillis);
  // Pods come and go, so permissions speak of what makes them.
  const maker = links.findLast(({ source }) => source === undefined)?.resource ?? nameOf(refOfObject(pod));
  return { exec: { pod: refOfObject(pod), container, command: input.command } satisfies Exec, maker };
});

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
            yield* plans.keep(asking, exec);
            const { pod, container } = exec;
            return [
              {
                target: `${cluster}/${maker}`,
                group: [`${cluster}/${pod.namespace}`, cluster],
                about: `In the pod ${pod.name}, container ${container}`,
                detail: yield* written(exec.command),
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
            const [out, err] = [printing(call.output), printing(call.output)];
            const ended = yield* execute(api, exec, { stdout: out.take, stderr: err.take }).pipe(
              Effect.timeoutOption(Duration.seconds(seconds)),
            );
            const [stdout, stderr] = [out.end(), err.end()];
            const printed = [stdout, ...(stderr === "" ? [] : ["--- stderr", stderr])].join("\n").trim();
            const what = `What the command printed in ${pod.name}`;
            if (Option.isNone(ended)) {
              const { text } = fromCluster(what, {}, printed);
              return yield* Tool.failed(
                `It has not ended within ${Plural.count(seconds, "second")}, and may still run there.\n${printed === "" ? "It printed nothing." : text}`,
              );
            }
            const exitCode = ended.value;
            const value = { pod: pod.name, container, exitCode, stdout, stderr };
            const { text } = fromCluster(what, value, printed === "" ? "[Nothing]" : printed);
            return { value, text: `${text}\nExit code ${exitCode}`, exitCode };
          }),
        ),
      ),
  });
};
