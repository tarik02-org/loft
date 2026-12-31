// @module-tag database
import { ModelId } from "@loft/domain/Model";
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { makeSpawned } from "./support/loft/spawnedServer.ts";
import { forFile } from "./support/forFile.ts";

const VALUE = "seen-4a/Kd+81vHjNeZq";

const server = await forFile(makeSpawned({ LOFT_DEMO: "true", LOFT_LOG_LEVEL: "debug" }));
await forFile(server.start);

const openIn = (threadId: ThreadId) =>
  Effect.gen(function* () {
    return (yield* server.loft["requests.open"]()).find((request) => request.threadId === threadId);
  });

it.live("says the value of a secret that was asked for neither in the log nor in anything that the app gets", () =>
  Effect.gen(function* () {
    const call = `! ask_for_credential ${JSON.stringify({ need: "To look", kind: "token", service: "GitHub" })}`;
    const { id } = yield* server.loft["threads.start"]({
      place: { parentId: null, environmentIds: [] },
      model: ModelId.make("demo/echo"),
      effort: null,
      message: { text: call, attachmentIds: [] },
    });
    const request = yield* openIn(id).pipe(
      waitUntil("the agent to ask", (found) => found !== undefined),
      Effect.flatMap(Effect.fromNullishOr),
    );
    const answer = (value: unknown, name = "seen") => ({
      requestId: request.id,
      answer: { _tag: "Given", ref: `loft/${name}` },
      credentials: [{ _tag: "New", name, value, zones: null }],
    });
    // Past the client, which would not send what is wrong.
    const said = (payload: unknown) =>
      Effect.flatMap(server.post("/api/rpc", { tag: "requests.answer", payload }), (response) =>
        Effect.promise(() => response.text()),
      );
    // What is wrong with them is said too, and not what was in them.
    const refused = yield* Effect.forEach(
      [
        answer({ _tag: "Secret", value: `${VALUE}\0` }),
        answer({ _tag: "Ssh", privateKey: VALUE }),
        answer({ _tag: "Secret", value: VALUE }, "Not A Name"),
        answer({ _tag: "Login", username: VALUE }),
      ],
      (payload) => Effect.map(said(payload), (text) => (text.includes('"Success"') ? "taken" : text)),
      { concurrency: "unbounded" },
    );
    yield* said(answer({ _tag: "Secret", value: VALUE }));
    yield* server.loft["requests.ofThread"]({ threadId: id }).pipe(
      waitUntil("the answer", (all) => all.every((one) => one.answer !== null)),
    );
    const items = yield* server.items(id);
    const told = yield* Effect.all(
      [
        server.loft["requests.ofThread"]({ threadId: id }),
        server.loft["requests.open"](),
        server.loft["threads.list"](),
        server.loft["credentials.list"](),
        server.loft["credentials.given"](),
        server.loft["projects.list"](),
      ],
      { concurrency: "unbounded" },
    );
    expect(refused).not.toContain("taken");
    const everything = JSON.stringify([refused, items, told]);
    expect(everything).toContain("loft/seen");
    expect(everything).not.toContain(VALUE);
    // It may be read here a little later than it was said.
    yield* Effect.sync(() => server.log()).pipe(waitUntil("its log", (log) => log.includes("Listening")));
    expect(server.log()).not.toContain(VALUE);
  }),
);
