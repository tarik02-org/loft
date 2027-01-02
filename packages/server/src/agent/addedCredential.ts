import { ask } from "@loft/database/Store";
import type { CallId } from "@loft/domain/CallId";
import { CredentialName } from "@loft/domain/Keychain";
import type { Project, ProjectId } from "@loft/domain/Project";
import { meantOf } from "@loft/domain/projectTree";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ThreadStore } from "../history/ThreadStore.ts";
import { idFrom } from "../idFrom.ts";
import { Projects } from "../projects/Projects.ts";

/** What the person is asked for a credential that an agent adds. */
export const KIND = "credential.add";

/** What a call makes has this ID, so that one which goes on after a restart finds it. */
export const newIdFor = (threadId: ThreadId, callId: CallId) => idFrom(`${threadId} ${callId}`);

/** For the card, without what there is nothing to say of. */
export const factsOf = (facts: Readonly<Record<string, string | null>>): string =>
  Object.entries(facts)
    // On one line, so that no fact of the agent's reads as another one.
    .flatMap(([what, fact]) => (fact === null || fact === "" ? [] : [`${what}: ${fact.replaceAll(/\s+/g, " ")}`]))
    .join("\n");

export const keptFor = Schema.optionalKey(
  Schema.Literals(["conversation", "project"]).annotate({
    description:
      "Without it, all projects of this zone may ask for it. `project` is for this one and those inside it: no other learns that it is there, such as of the password of its database. `conversation` keeps it for this one alone, and deletes it with that, until the person moves it: for what came up here and nothing else needs",
  }),
);
export type KeptFor = typeof keptFor.Type | undefined;
export const ONLY_THREAD = "Only this thread";
export const onlyProject = ({ name }: Pick<Project, "name">): string => `The project ${name}, and those inside it`;
/** Said on the card in the place of the zone. */
export const whoseSaid = (whose: KeptFor, project: Pick<Project, "name">) =>
  whose === "conversation"
    ? { "Kept for": ONLY_THREAD }
    : whose === "project"
      ? { "Kept for": onlyProject(project) }
      : undefined;
/** The project that is meant by `project`. */
export const makeProjectMeant = Effect.fnUntraced(function* (projectId: ProjectId) {
  const projects = yield* Projects;
  const threadStore = yield* ThreadStore;
  return Effect.fnUntraced(function* () {
    const { own, parents } = yield* Effect.orDie(projects.equipped(projectId));
    const all = yield* projects.list;
    const talking = (yield* ask(threadStore.list)).filter(({ parent }) => parent === null);
    const hasMore = ({ id }: Project) =>
      all.some(({ parentId }) => parentId === id) || talking.filter((one) => one.projectId === id).length > 1;
    return meantOf([...parents, own], hasMore) ?? own;
  });
});
/** The conversation that a thread is a part of: what a subagent keeps is for the agent that it works for too. */
export const conversationOf = (work: ReadonlyArray<Pick<Thread, "id" | "parent">>, own: ThreadId): ThreadId =>
  work.find(({ parent }) => parent === null)?.id ?? own;

const isName: (text: string) => boolean = Schema.is(CredentialName);
export const nameFrom = (wanted: string) =>
  isName(wanted)
    ? Effect.succeed(wanted)
    : Effect.fail(
        Tool.failed(`"${wanted}" cannot be a name: small letters, digits, dots and dashes, such as \`figma-token\`.`),
      );
