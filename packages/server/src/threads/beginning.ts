import { mustBeThere } from "@loft/database/statements";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { storable } from "@loft/database/storable";
import type * as Attachment from "@loft/domain/Attachment";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

import { Instances } from "../equipment/Instances.ts";
import { History } from "../history/History.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import type { Starting } from "../history/ThreadStore.ts";
import { Profiles } from "../profiles/Profiles.ts";
import { Projects } from "../projects/Projects.ts";
import { instancesOf } from "./instancesOf.ts";
import { makeModelChoice } from "./modelChoice.ts";
import { saidIn } from "./newMessage.ts";
import { makeOneThread } from "./oneThread.ts";
import { makePosting } from "./posting.ts";
import type { NewMessage, StartProject, Threads } from "./Threads.ts";
import { makeQueueing } from "./queueing.ts";
import { titleOf } from "./threadTitles.ts";

/** How threads begin: each with its first message, for a person, an automation, a program outside or another agent. */
export const makeBeginning = Effect.gen(function* () {
  const store = yield* ThreadStore;
  const inbox = yield* ThreadInbox;
  const history = yield* History;
  const projects = yield* Projects;
  const profiles = yield* Profiles;
  const instances = yield* Instances;
  const transaction = flow(yield* makeAtomically, orDieAway);
  const { get, meta } = yield* makeOneThread;
  const { checkModel, choiceBy, choiceForChild } = yield* makeModelChoice;
  const { claim, postWith, post, isForOutside } = yield* makePosting;
  const { queueIfFull } = yield* makeQueueing;

  const beginWith = Effect.fnUntraced(function* ({ equipment = [], folders: _folders, ...place }: Project.Beginning) {
    const isHere = new Map(equipment.map((one) => [one.ref, one.isHere]));
    const known = yield* instancesOf(instances, [...isHere.keys()]);
    return yield* projects.create({
      ...place,
      instances: known.map(({ ref, zones }) => ({ ref, zones, isHere: isHere.get(ref) === true })),
    });
  });

  const begin = Effect.fnUntraced(function* (
    {
      place,
      model: chosen,
      engine,
      effort,
      speed,
      context,
      cache,
      level,
      newId,
    }: Omit<Thread.StartThread, "message"> & { readonly newId?: string | undefined },
    message: NewMessage,
    titled: (files: ReadonlyArray<Attachment.Attachment>) => string,
    /** The agent that starts it, and what that is to access. */
    started?: { readonly by: StartProject["by"]; readonly as: Starting },
    prepare: StartProject["prepare"] = () => Effect.void,
  ) {
    return yield* transaction(
      Effect.gen(function* () {
        const project = "projectId" in place ? yield* projects.get(place.projectId) : yield* beginWith(place);
        const { settings } = yield* projects.equipped(project.id);
        const choice = yield* profiles.choose(chosen, { settings, engine, effort, speed, context, cache });
        yield* checkModel(settings, choice, choice.setup?.profile, yield* isForOutside(message));
        const files = yield* claim(message, project.id);
        const id = yield* ask(
          store.add({ ...choice, projectId: project.id, title: titled(files), startedBy: started?.by ?? null, newId }),
        );
        if (level !== undefined) {
          // What an agent or a program begins has it from them.
          yield* ask(store.setLevel(id, level, message.source === "user" && message.through === undefined));
        }
        yield* projects.followTitle(project.id);
        yield* history.begin(id);
        yield* prepare(project.id);
        yield* postWith({ id, projectId: project.id }, { ...message, begins: true }, files);
        if (started !== undefined) {
          yield* queueIfFull(id, started.by.threadId, started.as);
        }
        if (message.isQuiet === true && !("projectId" in place)) {
          yield* projects.update(project.id, { settled: true });
        }
        // Not after it: whoever asked has to know of what is stored, and wake its agent.
        return yield* Effect.orDie(get(id));
      }),
    );
  });

  return {
    start: Effect.fn("Threads.start")(({ message, title, ...thread }, prepare) =>
      begin(
        thread,
        { source: "user", ...message },
        (files) => title ?? titleOf({ ...message, text: saidIn(message) }, files),
        undefined,
        prepare,
      ),
    ),
    startAutomatic: Effect.fn("Threads.startAutomatic")(({ message, isQuiet, ...thread }, title) =>
      begin(thread, { source: "automation", ...message, isQuiet }, () => title),
    ),
    startFromOutside: Effect.fn("Threads.startFromOutside")(function* ({ message, title, most, ...thread }) {
      const { place } = thread;
      const within = "projectId" in place ? place.projectId : place.parentId;
      if ((yield* ask(inbox.countBegunOutside(within))) >= most) {
        return "tooOften";
      }
      const called = title ?? titleOf(message, []);
      return yield* begin(thread, { source: "outside", ...message }, () => called);
    }),
    startReport: Effect.fn("Threads.startReport")(function* ({ projectId, title, message, most, ...thread }) {
      if ((yield* ask(inbox.countBegunOutside(projectId))) >= most) {
        return "tooOften";
      }
      return yield* begin({ ...thread, place: { projectId } }, { source: "report", ...message }, () => title);
    }),
    startProject: Effect.fn("Threads.startProject")(function* ({
      by,
      name,
      task,
      handed,
      work,
      environmentIds,
      script,
      prepare,
    }) {
      const from = yield* meta(by.threadId);
      const { settings } = yield* projects.equipped(from.projectId);
      const place = { parentId: from.projectId, environmentIds, name };
      return yield* begin(
        { place, ...(yield* choiceBy(from, settings, work)) },
        { source: "agent", text: task, handed, sender: by, script },
        () => name,
        { by, as: "project.start" },
        prepare,
      );
    }),
    startBeside: Effect.fn("Threads.startBeside")(function* ({ by, projectId, title, task, handed, work, script }) {
      const { threadId, callId, isAwaited } = by;
      const from = yield* meta(threadId);
      const { settings } = yield* projects.equipped(projectId);
      return yield* begin(
        { place: { projectId }, ...(yield* choiceBy(from, settings, work)) },
        { source: "agent", text: task, handed, by: { threadId, title: from.title, isAwaited }, sender: by, script },
        () => title,
        // Who asked is told by the message, as with any other that it writes.
        { by: { threadId, callId, isAwaited: false }, as: "thread.start" },
      );
    }),
    createChild: Effect.fn("Threads.createChild")(function* ({
      parentId,
      callId,
      title,
      task,
      handed,
      work,
      knowsConversation = false,
      script,
    }) {
      const parent = yield* meta(parentId);
      const { settings } = yield* projects.equipped(parent.projectId);
      const chosen = yield* choiceForChild(parent, settings, work);
      yield* transaction(
        Effect.gen(function* () {
          const id = yield* store.addChild({ parentId, callId, title: storable(title), choice: chosen });
          if (id !== undefined) {
            if (work?.level !== undefined) {
              yield* store.setLevel(id, work.level);
            }
            const calledAt = knowsConversation ? yield* history.callAt(parentId, callId) : undefined;
            const before = calledAt === undefined ? 0 : ((yield* history.spokenAt(parentId, calledAt))?.before ?? 0);
            yield* history.begin(
              id,
              before === 0 ? undefined : { branchId: yield* history.branch(parentId), at: before },
            );
            const sender = { threadId: parentId, callId };
            yield* Effect.orDie(post({ ...parent, id }, { source: "agent", text: task, handed, sender, script }));
          }
        }),
      );
      return yield* Effect.flatMap(ask(store.childOf(parentId, callId)), mustBeThere("subagent"));
    }),
  } satisfies Pick<
    Threads["Service"],
    "start" | "startAutomatic" | "startFromOutside" | "startReport" | "startProject" | "startBeside" | "createChild"
  >;
});
