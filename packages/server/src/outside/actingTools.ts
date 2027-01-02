import type { NotFound, Rejected } from "@loft/domain/error";
import { renderMention } from "@loft/domain/Mention";
import { defaultChoice } from "@loft/domain/Settings";
import type { Resolved } from "@loft/domain/Settings";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { startedText } from "../agent/startThread.ts";
import { stoppedText } from "../agent/stopThread.ts";
import { sentTo, Wake } from "../agent/tellThread.ts";
import { APART, makeWhenRead, WITHOUT_WAKING } from "../agent/whenRead.ts";
import type { Outsider } from "../auth/Auth.ts";
import { Engines } from "../engines/Engines.ts";
import { Projects } from "../projects/Projects.ts";
import { NEW_PROJECT } from "../starting/newProject.ts";
import { LOOK_OUTSIDE, makeStarting, OPTIONS } from "../starting/starting.ts";
import { StartOptions, worksWith } from "../starting/StartOptions.ts";
import { WORK_OUTSIDE } from "../starting/whoIsMeant.ts";
import type { Asked } from "../starting/whoIsMeant.ts";
import { makeModelChoice } from "../threads/modelChoice.ts";
import { gone, idIn, makeFinding, noProject, projectNamed, THREAD_LINK } from "./naming.ts";
import { Outside } from "./Outside.ts";

const TELL = Tool.describe({
  name: "tell_thread",
  description:
    "Write to the agent of a thread: more to do, a question to one that knows something, or news that it needs. It remembers its own conversation and knows nothing of yours. The person sees the message there, with the name of your access. With `wake: false` you leave a note instead of asking for an answer. Otherwise, `wait_for_threads` gets its answer. To only see how it stands or what was said there, `read_mention` is enough.",
  input: Schema.Struct({ thread: THREAD_LINK, message: Schema.NonEmptyString, wake: Wake }),
});
const START = Tool.describe({
  name: "start_thread",
  description:
    "Start a thread in a project that is there. It is one of the person's threads, beside the others in their list, with the files, environments and instructions of that project. Its agent knows nothing of your conversation, so say everything it needs, and what to answer with. This returns once it has begun. To get its answer, `wait_for_threads`. Write to it with `tell_thread`.",
  input: Schema.Struct({
    title: Schema.NonEmptyString.check(Schema.isMaxLength(80)).annotate({
      description: "What it is called in the person's list, in 2 to 6 words",
    }),
    task: Schema.NonEmptyString,
    project: Schema.String.annotate({ description: "The project's link, `loft:project/…`" }),
    ...WORK_OUTSIDE,
  }),
});
const START_PROJECT = Tool.describe({
  name: "start_project",
  description:
    "Start a project inside one that is there, for work of its own: with an agent, files and, if it makes one, an environment of its own, and the instructions and equipment that are usual there. It is one of the person's projects, below that one in their list. Its agent knows nothing of your conversation, so say everything it needs, and what to answer with. This returns once it has begun. To get its answer, `wait_for_threads` with what this answers. Write to it with `tell_thread`. For more work in a project that is there, `start_thread`.",
  input: Schema.Struct({
    ...NEW_PROJECT,
    project: Schema.String.annotate({
      description: "The link of the one that it is to be inside of, `loft:project/…`",
    }),
    environments: Schema.optionalKey(
      Schema.Array(Schema.String).annotate({
        description: "Of those attached to that one, by name; the usual ones without it",
      }),
    ),
    ...WORK_OUTSIDE,
  }),
});
const LOOK = Tool.describe({
  name: "start_options",
  description: `${OPTIONS} Only for when the person or the task asks for something else than usual, or for another project.`,
  input: LOOK_OUTSIDE,
  output: StartOptions,
  readOnly: true,
});
const STOP = Tool.describe({
  name: "stop_thread",
  description:
    "Stop the agent of a thread whose work is no longer needed. What it did stays. The person may have asked it for something else, so be sure of it.",
  input: Schema.Struct({ thread: THREAD_LINK }),
});

const notStarted = (error: NotFound | Rejected) => (error._tag === "NotFound" ? noProject : Tool.failed(error.message));

/** With which a program outside has agents do something. */
export const makeActingTools = Effect.fn("makeActingTools")(function* () {
  const engines = yield* Engines;
  const outside = yield* Outside;
  const projects = yield* Projects;
  const finding = yield* makeFinding();
  const starting = yield* makeStarting();
  const { usableDefault } = yield* makeModelChoice();
  const whenRead = yield* makeWhenRead();
  /** With which it begins threads where it says nothing. */
  const usualIn = Effect.fnUntraced(function* (settings: Resolved) {
    return settings.model?.value ?? (yield* engines.allowed(settings))[0]?.id;
  });
  return (who: Outsider): { readonly [Name in "tell" | "look" | "start" | "startProject" | "stop"]: Tool.Tool } => {
    const { found, named, titleFor } = finding(who);
    /** A project by its link, and what works in what is started there. */
    const startingIn = Effect.fnUntraced(function* (link: string, asked: Asked) {
      const projectId = projectNamed(link) ?? (yield* noProject);
      if (!(yield* outside.projects(who)).some(({ id }) => id === projectId)) {
        return yield* noProject;
      }
      const { settings } = yield* Effect.catchTag(projects.equipped(projectId), "NotFound", () => noProject);
      const usual = yield* usualIn(settings);
      if (usual === undefined) {
        return yield* Tool.failed(
          "There is no model that this project may use. The person can add one in the settings.",
        );
      }
      const { work } = yield* starting.pick(asked, {
        settings,
        levels: outside.levelsIn(who, projectId),
        usual: usableDefault(settings, usual).pipe(
          Effect.flatMap(Effect.fromNullishOr),
          Effect.catchTag("NoSuchElementError", () =>
            Tool.failed("Say a `model`: the usual one cannot be used there."),
          ),
        ),
      });
      return { projectId, choice: { ...defaultChoice(settings, work.model ?? usual), ...work } };
    });
    return {
      look: LOOK(
        Effect.fnUntraced(function* (asked) {
          return yield* starting.options(asked, {
            projects: yield* outside.acting(who),
            levelsIn: ({ id }) => outside.levelsIn(who, id),
            seesSetup: false,
            about: Effect.fnUntraced(function* (_project, offers) {
              const { settings } = offers;
              const usual = yield* usualIn(settings);
              const choice = usual === undefined ? undefined : yield* usableDefault(settings, usual);
              return {
                usual:
                  choice === undefined
                    ? {}
                    : { thread: worksWith(offers, { ...choice, profile: choice.setup?.profile }) },
              };
            }),
          });
        }),
      ),
      tell: TELL(
        Effect.fnUntraced(function* ({ thread: name, message: text, wake = true }) {
          const id = idIn(name) ?? (yield* gone);
          const thread = yield* found(id);
          const read =
            !wake || thread === undefined
              ? undefined
              : yield* whenRead
                  .before(thread, { by: "outside", isToldOf: false })
                  .pipe(Effect.catchTag("NotFound", () => Effect.fail(gone)));
          yield* outside
            .tell(who, id, text, { wake })
            .pipe(
              Effect.catchTag(["NotFound", "Rejected"], (error) =>
                error._tag === "NotFound" ? gone : Tool.failed(error.message),
              ),
            );
          const target = { id, title: thread?.title ?? "the thread" };
          if (!wake) {
            return sentTo(target, WITHOUT_WAKING);
          }
          const isApart = yield* whenRead.isApart(
            id,
            (message) => message._tag === "User" && message.from === "outside" && message.text === text,
          );
          return sentTo(target, isApart ? APART : read);
        }),
      ),
      start: START(
        Effect.fnUntraced(function* ({ title, task, project: link, ...asked }) {
          const { projectId, choice } = yield* startingIn(link, asked);
          const started = yield* outside
            .start(who, { ...choice, projectId, title, text: task })
            .pipe(Effect.catchTag(["NotFound", "Rejected"], notStarted));
          return startedText(started);
        }),
      ),
      startProject: START_PROJECT(
        Effect.fnUntraced(function* ({ name, task, project: link, environments = [], ...asked }) {
          const { projectId: parentId, choice } = yield* startingIn(link, asked);
          const started = yield* outside
            .startProject(who, { ...choice, parentId, name, text: task, environments })
            .pipe(Effect.catchTag(["NotFound", "Rejected"], notStarted));
          // The thread comes first: that is what the other tools take of an answer.
          return `${startedText(started)} in the new project ${renderMention({ kind: "project", id: started.projectId, label: name })}`;
        }),
      ),
      stop: STOP(
        Effect.fnUntraced(function* ({ thread: name }) {
          const thread = yield* named(name);
          yield* Effect.catchTag(outside.stop(who, thread.id), ["NotFound", "Rejected"], (error) =>
            error._tag === "NotFound" ? gone : Tool.failed(error.message),
          );
          const title = yield* titleFor(thread.id);
          // Who may not read is not told either whether it was at work.
          const isAtWork =
            title === undefined ||
            thread.state === "running" ||
            thread.queuedAt !== undefined ||
            thread.leftCalls !== undefined;
          return stoppedText({ id: thread.id, title: title ?? "the thread" }, isAtWork);
        }),
      ),
    };
  };
});
