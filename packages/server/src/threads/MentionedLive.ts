import { ask } from "@loft/database/Store";
import type { Citation } from "@loft/domain/Citation";
import { isGiven, ticketOf } from "@loft/domain/Computer";
import { MCP, refOf, SKILL } from "@loft/domain/Equipment";
import { evidentSecret } from "@loft/domain/evidentSecret";
import { parseFileId } from "@loft/domain/FilePlace";
import { standingIn } from "@loft/domain/Instance";
import type { LineComment, NewLineComment } from "@loft/domain/LineComment";
import * as Mention from "@loft/domain/Mention";
import { calledSkillOf } from "@loft/domain/Skill";
import type * as Project from "@loft/domain/Project";
import { parseFragmentId } from "@loft/domain/Reference";
import { TerminalId } from "@loft/domain/Terminal";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Catalog } from "../catalog/Catalog.ts";
import { ComputerStore } from "../environments/ComputerStore.ts";
import { TicketStore } from "../environments/TicketStore.ts";
import { Instances } from "../equipment/Instances.ts";
import { instancesOf } from "./instancesOf.ts";
import { Attachments } from "../files/Attachments.ts";
import { FolderStore } from "../folders/FolderStore.ts";
import { keepFolder } from "../folders/keepFolder.ts";
import { FolderStoreLive } from "../folders/FolderStoreLive.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { Projects } from "../projects/Projects.ts";
import { References } from "../references/References.ts";
import { TerminalStore } from "../terminals/TerminalStore.ts";
import { TerminalStoreLive } from "../terminals/TerminalStoreLive.ts";
import { Mentioned } from "./Mentioned.ts";

/** The code of a comment is left out if there is a secret in it. */
const withoutSecrets = (comment: NewLineComment): NewLineComment => {
  if (comment._tag !== "Lines") {
    return comment;
  }
  const all = [...comment.above, ...comment.lines, ...comment.below].map(({ text }) => text).join("\n");
  return evidentSecret(all) === undefined ? comment : { ...comment, above: [], lines: [], below: [] };
};

export const makeMentioned = Effect.fn("makeMentioned")(function* () {
  const store = yield* ThreadStore;
  const computers = yield* ComputerStore;
  const uses = yield* TicketStore;
  const folders = yield* FolderStore;
  const terminals = yield* TerminalStore;
  const projects = yield* Projects;
  const catalog = yield* Catalog;
  const instances = yield* Instances;
  const attachments = yield* Attachments;
  const references = yield* References;

  const bring = Effect.fn("Mentioned.bring")(function* (
    { id: threadId, projectId }: Pick<Thread.Thread, "id" | "projectId">,
    text: string,
    quoted: ReadonlyArray<Citation> = [],
  ) {
    const mentions = Map.groupBy(
      Mention.mentionsIn(text).filter(({ plugin }) => plugin === undefined),
      ({ kind }) => kind,
    );
    if (mentions.size === 0) {
      return;
    }
    const ids = (kind: Mention.MentionKind) => (mentions.get(kind) ?? []).map(({ id }) => id);
    const environmentIds = new Set(ids("environment"));
    const [threadIds, terminalIds, projectIds] = [
      [
        ...ids("thread"),
        ...ids("message").flatMap((id) =>
          quoted.some((one) => one.id === id) ? [] : (parseFragmentId(id)?.threadId ?? []),
        ),
      ],
      ids("terminal"),
      [...ids("files"), ...ids("project"), ...ids("file").flatMap((id) => parseFileId(id)?.projectId ?? [])],
    ];
    const elsewhere = new Set([
      ...projectIds,
      ...(threadIds.length === 0 ? [] : yield* ask(store.projectsOf(threadIds))),
      ...(yield* Effect.forEach(terminalIds, (id) => ask(terminals.get(TerminalId.make(id))))).flatMap(
        (terminal) => terminal?.projectId ?? [],
      ),
    ]);
    const zoneIds =
      elsewhere.size === 0
        ? []
        : (yield* projects.list).flatMap(({ id, zoneId }) => (elsewhere.has(id) ? [zoneId] : []));
    const called = yield* instancesOf(
      instances,
      // One of a server comes with that, as it mostly needs its tools.
      ids("skill").map((id) => {
        const { server, name } = calledSkillOf(id);
        return server === null ? refOf(SKILL, name) : refOf(MCP, server);
      }),
    );
    const view = called.length === 0 ? undefined : (yield* projects.equipped(projectId, threadId)).view;
    yield* projects.bring(projectId, {
      threadId,
      by: "person",
      instances: [
        ...(yield* instancesOf(instances, ids("equipment"))),
        // One that is turned off is brought in where one sees that. The agent hears that it was called, and is not here.
        ...called.filter(
          (instance) =>
            instance.isTurnedOff !== true && view !== undefined && standingIn(view, instance).standing !== "off",
        ),
      ],
      environmentIds: (yield* catalog.environments).filter(({ id }) => environmentIds.has(id)).map(({ id }) => id),
      zoneIds: [...new Set(zoneIds)],
    });
  });

  const bringPlaces: Mentioned["Service"]["places"] = Effect.fn("Mentioned.places")(function* (
    { id: threadId, projectId },
    { folders: meant, files },
  ) {
    const links = yield* Effect.forEach(files, ({ id }) => attachments.get(id));
    const environmentIds = new Set([
      ...meant.map(({ environmentId }) => environmentId),
      ...links.flatMap(({ link }) => link?.environmentId ?? []),
    ]);
    if (environmentIds.size === 0) {
      return [];
    }
    yield* projects.bring(projectId, { threadId, by: "person", environmentIds: [...environmentIds] });
    const tickets: Array<Thread.MessageTicket> = [];
    for (const { environmentId, environment, path } of [...meant, ...links.flatMap(({ link }) => link ?? [])]) {
      const computer = environmentId === null ? undefined : yield* ask(computers.get(environmentId));
      const ticket =
        computer === undefined || isGiven(computer.rules ?? { folders: [] }, path)
          ? undefined
          : ticketOf(computer.tickets, path);
      if (environmentId !== null && ticket !== undefined) {
        yield* ask(uses.use({ environmentId, path: ticket.path }, threadId));
        tickets.push({ path, environment, waits: ticket.waits });
      }
    }
    // A project works in what is there to stay.
    const seen = meant.flatMap((one) =>
      one.seen === undefined || tickets.some(({ path }) => path === one.path) ? [] : [one.seen],
    );
    if (seen.length > 0) {
      yield* ask(folders.turn(projectId));
      yield* Effect.forEach(
        seen,
        (folder) => ask(keepFolder(folders, projectId, folder, { isMain: false, by: "person" })),
        { discard: true },
      );
    }
    return tickets;
  });

  const citations = Effect.fn("Mentioned.citations")(function* (
    threadId: Thread.ThreadId,
    text: string,
    quoted: ReadonlyArray<Citation> = [],
  ) {
    const ids = Mention.mentionsIn(text).flatMap((mention) =>
      mention.plugin === undefined && mention.kind === "message" && !quoted.some(({ id }) => id === mention.id)
        ? [mention.id]
        : [],
    );
    const read = Effect.fnUntraced(function* (id: string) {
      const fragment = parseFragmentId(id);
      if (fragment === undefined) {
        return [];
      }
      const citation = yield* references.cite(fragment);
      return [fragment.threadId === threadId ? { ...citation, thread: null } : citation];
    });
    const found = yield* Effect.forEach(new Set(ids), (id) =>
      Effect.catchTag(read(id), "NotFound", () => Effect.succeed([])),
    );
    return found.flat();
  });

  const lineComments = Effect.fn("Mentioned.lineComments")(function* (
    projectId: Project.ProjectId,
    comments: ReadonlyArray<NewLineComment>,
  ) {
    if (comments.length === 0) {
      return [];
    }
    const ids = new Set(comments.flatMap(({ of }) => (of._tag === "Repository" ? [of.id] : [])));
    const places = (yield* Effect.forEach(ids, (id) => ask(folders.get(id)))).flatMap((folder) =>
      folder?.projectId === projectId ? [folder] : [],
    );
    const environments = yield* catalog.environments;
    return comments.map((one): LineComment => {
      const place = places.find(({ id }) => one.of._tag === "Repository" && one.of.id === id);
      return {
        ...withoutSecrets(one),
        environment: environments.find(({ id }) => id === place?.environmentId)?.name ?? null,
        repository: place?.path ?? null,
      };
    });
  });

  return Mentioned.of({ bring, places: bringPlaces, citations, lineComments });
});

export const MentionedLive = Layer.effect(Mentioned, makeMentioned()).pipe(
  Layer.provide(Layer.mergeAll(ThreadStoreLive, FolderStoreLive, TerminalStoreLive)),
);
