import type { Line } from "@loft/domain/Permission";
import type { McpServer as Known } from "@loft/domain/McpServer";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import type { Answer, Request } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { serve } from "@loft/mcp/testing/servers";
import type { Handler } from "@loft/mcp/testing/servers";

import { McpRegistry } from "../../../src/mcp/McpRegistry.ts";
import { Requests } from "../../../src/access/Requests.ts";
import { askedBy, thread, zone } from "../loft/acting.ts";
import { projectIn } from "../threads.ts";
import { projectSays } from "../policies.ts";

/** A server that goes on while Loft restarts, until it is stopped or the scope closes. */
export const startOutside = Effect.fnUntraced(function* (makeHandler: (origin: string) => Handler, port?: number) {
  const scope = yield* Scope.fork(yield* Effect.scope);
  const url = yield* Scope.provide(serve(makeHandler, port), scope);
  return { url, port: Number(new URL(url).port), stop: Scope.close(scope, Exit.void) };
});

let count = 0;

/** Lets threads of a zone use a server of the test, as a person does in the settings. */
export const added = Effect.fnUntraced(function* (
  url: string,
  zoneIds: ReadonlyArray<ZoneId>,
  more: Partial<Known> = {},
) {
  const name = McpServerName.make(`server${(count += 1)}`);
  return yield* (yield* McpRegistry).create(
    { name, title: name, at: atAddress(url, true), signIn: { _tag: "None" }, zones: onlyIn(...zoneIds), ...more },
    { level: "on" },
  );
});

/** A thread in a zone of its own, with what its project says that agents may do. */
export const zoned = Effect.fnUntraced(function* (...lines: ReadonlyArray<Line>) {
  const { id: zoneId } = yield* zone;
  const project = yield* projectIn(zoneId, { name: `project ${zoneId}` });
  yield* projectSays(project.id, ...lines);
  return { zoneId, project, started: yield* thread([], project.id) };
});

export const asked = ({ id }: Pick<Thread.Thread, "id">, open?: number) => askedBy(id, open);

export const answer = Effect.fnUntraced(function* (request: Request | undefined, given: Answer) {
  if (request !== undefined) {
    yield* (yield* Requests).answer(request.id, given);
  }
});
