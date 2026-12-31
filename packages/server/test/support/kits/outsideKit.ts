import { ModelId } from "@loft/domain/Model";
import { CreatedToken } from "@loft/domain/Auth";
import type { Limits } from "@loft/domain/Auth";
import type { LevelId } from "@loft/domain/LevelId";
import type { Project, ProjectId } from "@loft/domain/Project";
import { ACCESSES } from "@loft/domain/TurnedOff";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { cookieOf, makeMachine, PASSWORD, signIn } from "../loft/apiServer.ts";
import type { Machine, Server } from "../loft/apiServer.ts";

export const NOWHERE = "00000000-0000-4000-8000-000000000000";
export const message = (text: string) => ({ text, attachmentIds: [] });

const decodeToken = Schema.decodeUnknownSync(Schema.fromJsonString(CreatedToken));

/** Under a name, as the compiler would write all of it out. */
interface Owner extends Effect.Success<ReturnType<Server["loft"]>> {}

/** A server with its owner, for tests of what programs outside get, and what they do there. */
export const makeOutsideWith = Effect.fnUntraced(function* (variables: Readonly<Record<string, string>>) {
  const machine: Machine = yield* makeMachine;
  const server: Server = yield* machine.start(variables);
  yield* server.request("POST /api/auth/setup", { body: { secret: server.setupSecret() ?? "", password: PASSWORD } });

  const session = { cookie: cookieOf(yield* signIn(server)) };
  const owner: Owner = yield* server.loft(session);

  let names = 0;
  /** An access made in the settings: how it signs in, and where it is removed. */
  const token = Effect.fnUntraced(function* (limits: Limits | null) {
    names += 1;
    const { text } = yield* server.request("POST /api/auth/tokens", {
      headers: session,
      body: { name: `program ${names}`, limits, days: null },
    });
    const { token: made, secret } = decodeToken(text);
    return {
      id: made.id,
      name: made.name,
      bearer: { authorization: `Bearer ${secret}` },
      path: `/api/auth/tokens/${made.id}`,
    };
  });
  const within = (projectId: ProjectId, level: LevelId = "colleague") =>
    token([{ level, reach: { _tag: "Projects", projectIds: [projectId] } }]);

  const project = (name: string, parentId: ProjectId | null = null) =>
    owner["projects.create"]({
      parentId,
      name,
      settings: { instructions: `how ${name} is run` },
    });
  /** An idle thread in a project of its own inside this one. */
  const thread = (parent: Project, text: string) =>
    Effect.gen(function* () {
      const { id, projectId } = yield* owner["threads.start"]({
        place: { parentId: parent.id, environmentIds: [] },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: message(text),
      });
      const [begun] = yield* owner["threads.some"]({ threadIds: [id] }).pipe(
        waitUntil(`thread ${id} at rest`, ([one]) => one?.state === "idle"),
      );
      return { id, projectId, title: begun?.title ?? "" };
    });
  const turnAccess = (row: string, isOff: boolean) => owner["turnedOff.set"]({ page: ACCESSES, row, isOff });
  return { machine, server, session, owner, token, turnAccess, within, project, thread };
});
export const makeOutside = makeOutsideWith({});
