import type { Environment } from "@loft/domain/Environment";
import type { RenewCost } from "@loft/domain/Machine";
import { CPUS, DISK_GB, isChangeWithin, MEMORY_MB, sizeOf } from "@loft/domain/Template";
import type { MachineSize } from "@loft/domain/Template";
import { foldersThatStay, templateUpdate } from "@loft/domain/templateUpdate";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Plural from "@loft/utils/Plural";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import { Machines } from "../machines/Machines.ts";
import { MachineTemplates } from "../machines/MachineTemplates.ts";
import { Projects } from "../projects/Projects.ts";
import { Terminals } from "../terminals/Terminals.ts";
import { makeBeginOnce } from "./sending.ts";
import { asOwn } from "./developing.ts";

const TOOL = "change_environment";

export const gigabytes = (memoryMb: number) => Number((memoryMb / 1024).toFixed(2));
/** What becomes different, in numbers. */
const differenceOf = (before: MachineSize, after: MachineSize): ReadonlyArray<string> => [
  ...(before.cpus === after.cpus ? [] : [`CPUs ${before.cpus} → ${after.cpus}`]),
  ...(before.memoryMb === after.memoryMb
    ? []
    : [`memory ${gigabytes(before.memoryMb)} → ${gigabytes(after.memoryMb)} GB`]),
  ...(before.diskGb === after.diskGb ? [] : [`disk ${before.diskGb} → ${after.diskGb} GB`]),
];
const isInside = (value: number, { min, max }: { readonly min: number; readonly max: number }) =>
  value >= min && value <= max;
const costs = (cost: RenewCost, stays: ReadonlyArray<string>) =>
  ({
    live: "while it runs",
    restart: "with a restart, which stops all programs in it",
    anew: `by making it anew: only ${stays.join(", ")} stays`,
  })[cost];

/** Lets an agent have more of an environment that Loft made, or what its template says by now, once the person agrees. */
export const makeChangeTool = Effect.fn("makeChangeTool")(function* (
  threadId: Thread.ThreadId,
  projectId: Project.ProjectId,
) {
  const access = yield* Access;
  const beginOnce = yield* makeBeginOnce(threadId);
  const machines = yield* Machines;
  const templates = yield* MachineTemplates;
  const projects = yield* Projects;
  const terminals = yield* Terminals;

  /** Who else would lose what runs there. */
  const othersIn = Effect.fnUntraced(function* ({ id }: Environment) {
    const running = yield* terminals.runningIn(id);
    const threads = new Map(
      running.flatMap(({ thread }) => (thread === null || thread.id === threadId ? [] : [[thread.id, thread.title]])),
    );
    const shells = running.filter(({ thread }) => thread === null).length;
    return [
      ...(threads.size === 0
        ? []
        : [
            `${Plural.count(threads.size, "other thread")} (${[...threads.values()].map((one) => `“${one}”`).join(", ")})`,
          ]),
      ...(shells === 0 ? [] : ["the person, in a terminal"]),
    ];
  });

  return Tool.own({
    name: TOOL,
    rareFor: "more CPUs, memory or disk of a sandbox, or its newest template",
    description:
      "Change the size of an environment that Loft made for you, or bring it to what its template says by now. Ask for this if a program runs out of memory or disk there. The person may have to agree. Mostly programs keep running; the answer says if not.",
    input: Schema.Struct({
      environment: Schema.optionalKey(
        Schema.NonEmptyString.annotate({ description: "By name; the only one that Loft made without it" }),
      ),
      cpus: Schema.optionalKey(Schema.Int),
      memory_gb: Schema.optionalKey(Schema.Finite),
      disk_gb: Schema.optionalKey(Schema.Int.annotate({ description: "It can only grow" })),
      to_template: Schema.optionalKey(
        Schema.Boolean.annotate({ description: "Instead of a size: all that its template says by now" }),
      ),
      force: Schema.optionalKey(
        Schema.Boolean.annotate({ description: "Also if that stops what others run there. Try without it first" }),
      ),
      reason: Schema.NonEmptyString.annotate({ description: "In a sentence: the person decides by it" }),
    }),
    output: Schema.Struct({ environment: Schema.String, programs: Schema.Literals(["kept", "stopped"]) }),
    resumable: true,
    leavable: true,
    run: Effect.fnUntraced(function* (input, { callId }) {
      const equipped = yield* Effect.orDie(projects.equipped(projectId, threadId));
      const all = yield* machines.list;
      const own = equipped.environments.flatMap((environment) => {
        const machine = all.find(({ environmentId }) => environmentId === environment.id);
        return machine === undefined ? [] : [{ environment, machine }];
      });
      const [only, ...others] = own.filter(
        ({ environment }) => input.environment === undefined || environment.name === input.environment,
      );
      if (only === undefined || others.length > 0) {
        return yield* Tool.failed(
          own.length === 0
            ? "Loft made no environment of this conversation, so there is none to change."
            : `Name one of these in \`environment\`: ${own.map(({ environment }) => environment.name).join(", ")}`,
        );
      }
      const { environment, machine } = only;
      const { id, name } = environment;
      const before = sizeOf(machine.spec);
      const wanted = {
        cpus: input.cpus ?? before.cpus,
        memoryMb: input.memory_gb === undefined ? before.memoryMb : Math.round(input.memory_gb * 1024),
        diskGb: input.disk_gb ?? before.diskGb,
      };
      const isTemplate = input.to_template === true;
      const template =
        environment.target._tag === "Made"
          ? yield* Effect.catchTag(templates.get(environment.target.templateId), "NotFound", () => Effect.undefined)
          : undefined;
      if (isTemplate && template === undefined) {
        return yield* Tool.failed(`The template of ${name} is gone, so it stays as it is.`);
      }
      const update = isTemplate && template !== undefined ? templateUpdate(machine, template) : undefined;
      const size = update === undefined ? wanted : sizeOf(update.spec);
      if (!isInside(size.cpus, CPUS) || !isInside(size.memoryMb, MEMORY_MB) || !isInside(size.diskGb, DISK_GB)) {
        return yield* Tool.failed("No environment can have that size.");
      }
      const parts = [
        ...differenceOf(before, size),
        ...(update?.parts ?? [])
          .filter((part) => part !== "cpus" && part !== "memoryMb" && part !== "diskGb")
          .map((part) => (part === "folders" ? `folders to archive: ${update?.spec.folders.join(", ")}` : part)),
      ];
      if (parts.length === 0) {
        return yield* Tool.failed(
          isTemplate
            ? `${name} is as its template says already.`
            : `${name} has ${before.cpus} CPUs, ${gigabytes(before.memoryMb)} GB of memory and a disk of ${before.diskGb} GB already.`,
        );
      }
      const change = (may: "ask" | RenewCost) =>
        Effect.catchTag(
          isTemplate
            ? machines.renew(id, { may })
            : machines.resize(id, { size, may: may === "anew" ? "restart" : may }),
          ["NotFound", "Rejected"],
          Tool.toFailure,
        );
      const cost: RenewCost = yield* change("ask");
      const losing = cost === "live" ? [] : yield* othersIn(environment);
      if (losing.length > 0 && input.force !== true) {
        return yield* Tool.failed(
          `This ${cost === "anew" ? "makes it anew" : "restarts it"}, which stops what others run there: ${losing.join(" and ")}. Nothing was changed. If you mean it, call again with \`force: true\`.`,
        );
      }
      const stays = foldersThatStay(machine.spec, update?.spec ?? machine.spec);
      const what = `${name}: ${parts.join(", ")}, ${costs(cost, stays)}`;
      const mayGrow =
        !isTemplate && cost === "live" && template !== undefined && isChangeWithin(before, size, template.growsTo);
      yield* access.check(
        { threadId, callId },
        {
          ...asOwn(
            TOOL,
            [input.reason, what, ...(losing.length === 0 ? [] : [`Forced: it stops ${losing.join(" and ")}`])].join(
              "\n\n",
            ),
          ),
          ...(mayGrow ? { like: { kind: "environment.create", target: template.name } } : {}),
        },
      );
      yield* beginOnce(callId);
      const paid: RenewCost = yield* change(cost);
      if (paid !== cost) {
        return yield* Tool.failed(`It would cost more by now (${costs(paid, stays)}), so nothing was changed.`);
      }
      yield* Effect.scoped(machines.use(environment)).pipe(
        Effect.catchTag("EnvironmentUnavailable", ({ detail }) =>
          Tool.failed(`${name} was changed, but isn't there now: ${detail}`),
        ),
      );
      return {
        value: { environment: name, programs: cost === "live" ? ("kept" as const) : ("stopped" as const) },
        text: `Done. ${what}.`,
      };
    }),
  });
});
