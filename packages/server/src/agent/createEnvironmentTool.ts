import * as Tool from "@loft/engine/Tool";
import type { ActionKind } from "@loft/domain/Access";
import { chainOf } from "@loft/domain/Permission";
import { heardIn } from "@loft/domain/Policy";
import type { MachineSpec, Template, TemplateId } from "@loft/domain/Template";
import type * as Thread from "@loft/domain/Thread";
import type * as Project from "@loft/domain/Project";
import { isIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import { Machines } from "../machines/Machines.ts";
import { MachineTemplates } from "../machines/MachineTemplates.ts";
import { Projects } from "../projects/Projects.ts";
import { gigabytes } from "./changeEnvironmentTool.ts";
import type { Equipped } from "../projects/Projects.ts";

const KIND: ActionKind = "environment.create";

const described = ({ image, cpus, memoryMb }: MachineSpec) => `${image}, ${cpus} CPU, ${memoryMb} MB`;
/** What agents may make of its sandboxes by themselves, as a part of a list. */
const growthOf = ({ growsTo }: Pick<Template, "growsTo">): ReadonlyArray<string> => {
  const { cpus, memoryMb, diskGb } = growsTo ?? {};
  const most = [
    ...(cpus === undefined ? [] : [`${cpus} CPU`]),
    ...(memoryMb === undefined ? [] : [`${gigabytes(memoryMb)} GB of memory`]),
    ...(diskGb === undefined ? [] : [`${diskGb} GB of disk`]),
  ];
  return most.length === 0 ? [] : [`up to ${most.join(" and ")} without asking`];
};
const foldersOf = ({ folders }: MachineSpec) => folders.map((folder) => `\`${folder}\``).join(", ");

/** Templates an agent can make an environment from. Those that a policy never allows are not worth a word. */
const offered = Effect.fnUntraced(function* (projectId: Project.ProjectId) {
  const templates = yield* (yield* MachineTemplates).list;
  if (templates.length === 0) {
    return [];
  }
  const projects = yield* Projects;
  const present = new Set(
    (yield* (yield* Machines).providers).flatMap(({ id, isOff }) => (isOff === true ? [] : [id])),
  );
  const { zoneId } = yield* Effect.orDie(projects.get(projectId));
  const sayings = yield* Effect.orDie(projects.saidIn(projectId));
  return templates.filter(
    ({ name, zones, provider }) =>
      present.has(provider) &&
      isIn(zones, zoneId) &&
      heardIn(chainOf({ kind: KIND, target: name }), sayings)?.word !== "never",
  );
});

const defaultTemplate = (templates: ReadonlyArray<Template>, configured: TemplateId | undefined) =>
  configured === undefined && templates.length === 1 ? templates[0] : templates.find(({ id }) => id === configured);

/** What the agent is told of environments that Loft makes; nothing if there are none, nor could be. */
export const describeMade = Effect.fnUntraced(function* (
  projectId: Project.ProjectId,
  { environments, settings }: Pick<Equipped, "environments" | "settings">,
) {
  const templates = yield* offered(projectId);
  const usual = defaultTemplate(templates, settings.template?.value);
  const attached = new Map(environments.map((one) => [one.id, one]));
  const made = (yield* (yield* Machines).list).flatMap(({ environmentId, spec, kept }) => {
    const { name, target } = attached.get(environmentId) ?? {};
    const template = templates.find(({ id }) => target?._tag === "Made" && id === target.templateId);
    const growth = template === undefined ? [] : growthOf(template);
    return name === undefined ? [] : [{ name, spec, kept, growth }];
  });
  const temporary = made.filter(({ kept }) => !kept).map(({ name }) => name);
  return [
    ...(made.length === 0
      ? []
      : [
          `Loft made these environments from templates: ${made.map(({ name, spec, growth }) => `${name} (${[`keeps ${foldersOf(spec)}`, ...growth].join("; ")})`).join(", ")}. One goes to sleep when no command runs there for a while, and wakes for your next one. After a longer time only the folders named here are kept, so work in them. If one is too small, or its template has changed, ask with \`change_environment\`.`,
        ]),
    ...(temporary.length === 0
      ? []
      : [
          `Temporary, and deleted when nobody needs them any more: ${temporary.join(", ")}. Commit and push what matters there.`,
        ]),
    ...(templates.length === 0
      ? []
      : [
          `You can ask for a new environment with \`create_environment\`, from one of these templates: ${templates.map((template) => `${template.name} (${[described(template), ...growthOf(template)].join(", ")})`).join("; ")}.${usual === undefined ? "" : ` Where you name none, it is ${usual.name}.`}`,
        ]),
  ].join("\n");
});

/** Lets an agent have an environment of its own, once the person agrees. */
export const makeCreateTool = Effect.fn("makeCreateTool")(function* (
  threadId: Thread.ThreadId,
  projectId: Project.ProjectId,
) {
  const access = yield* Access;
  const machines = yield* Machines;
  const projects = yield* Projects;
  const services = yield* Effect.context<Machines | MachineTemplates | Projects>();
  return Tool.own({
    name: "create_environment",
    rareFor: "another environment",
    description:
      "Make a new environment from a template, for this conversation, where none that you have will do. The person may have to agree, and it may take minutes.",
    input: Schema.Struct({
      template: Schema.optionalKey(
        Schema.NonEmptyString.annotate({
          description: "By name; the usual one without it",
        }),
      ),
      reason: Schema.NonEmptyString.annotate({
        description: "In a sentence: the person decides by it",
      }),
    }),
    output: Schema.Struct({ environment: Schema.String.annotate({ description: "Its name, for `at`" }) }),
    resumable: true,
    leavable: true,
    run: Effect.fnUntraced(function* ({ template: asked, reason }, { callId }) {
      const templates = yield* Effect.provideContext(offered(projectId), services);
      const { settings } = yield* Effect.orDie(projects.equipped(projectId));
      const template =
        asked === undefined
          ? defaultTemplate(templates, settings.template?.value)
          : templates.find(({ name }) => name === asked);
      if (template === undefined) {
        return yield* Tool.failed(
          `${asked === undefined ? "No template is usual here, so name one." : `There is no template "${asked}" for this conversation.`} ${templates.length === 0 ? "There are none at all: the person adds them in Settings, under Templates." : `There are: ${templates.map((one) => one.name).join(", ")}`}`,
        );
      }
      yield* access.check(
        { threadId, callId },
        { kind: KIND, target: template.name, detail: `${reason}\n\n${described(template)}` },
      );
      const environment = yield* Effect.mapError(
        machines.create({ templateId: template.id, projectId }, { threadId, callId }),
        Tool.toFailure,
      );
      yield* Effect.scoped(machines.use(environment)).pipe(
        // Nobody can do anything with it, and the agent will ask for another one.
        Effect.tapError(() =>
          Effect.ignore(machines.remove(environment.id), {
            log: "Warn",
            message: "An environment that failed is still there",
          }),
        ),
        Effect.mapError(({ detail }) => Tool.failed(`The environment was not made: ${detail}`)),
      );
      return {
        value: { environment: environment.name },
        text: `${environment.name} is ready. Name it in \`at\`, and work in ${foldersOf(template)}: only that is kept for long.`,
      };
    }),
  });
});
