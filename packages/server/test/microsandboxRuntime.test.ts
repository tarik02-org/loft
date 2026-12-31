// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { serve } from "@loft/mcp/testing/servers";
import { fileOf } from "@loft/plugin-microsandbox/Runtime";
import { makeMicrosandbox } from "@loft/plugin-microsandbox/server/plugin";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { forFile } from "./support/forFile.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";

// How it gets them is in `microsandboxReleases.test.ts`.

const services = await forFile(Layer.build(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)));
const bytes = new TextEncoder().encode("what runs the machines ".repeat(20_000));
const sum = await forFile(
  Effect.provideContext(
    Effect.flatMap(Digest.Digest, (digest) => digest.digestHex(Digest.sha256, bytes)),
    services,
  ),
);
const runtime = {
  version: "1.2.3",
  sha256: { "linux-x86_64": sum, "linux-aarch64": sum, "windows-x86_64": sum, "macos-aarch64": sum },
};
const [NAME, OTHER] = [fileOf(runtime, "linux-x86_64"), fileOf(runtime, "windows-x86_64")];

/** Has the releases below `/mirror`, until it is told to answer otherwise. */
const mirror = await forFile(
  Effect.gen(function* () {
    const now: { answer: (() => Response) | undefined } = { answer: undefined };
    const origin = yield* serve(() => () => Effect.sync(() => now.answer?.() ?? new Response(bytes)));
    return { address: `${origin}/mirror`, now };
  }),
);

/** A Loft whose releases of microsandbox are at an address. */
const loftWith = Effect.fnUntraced(function* (address: string) {
  const machine = yield* makeMachine;
  const server = yield* machine.start({}, { plugins: [makeMicrosandbox(runtime)] });
  const setup = yield* server.request("POST /api/auth/setup", {
    body: { secret: server.setupSecret(), password: PASSWORD },
  });
  const loft = yield* server.loft({ cookie: cookieOf(setup) });
  yield* loft["settings.change"]({ pluginOptions: { "microsandbox/releases": address } });
  return { get: (name: string) => server.request(`GET /link/files/${name}`) };
});

it.live("gives a release of the mirror that a person has set to whoever asks, and a word where it cannot", () =>
  Effect.gen(function* () {
    const { get } = yield* loftWith(mirror.address);
    const given = yield* get(NAME);
    expect([given.status, given.text === new TextDecoder().decode(bytes)]).toEqual([200, true]);
    expect((yield* get("microsandbox-1.2.2-linux-x86_64.tar.gz")).status).toBe(404);
    mirror.now.answer = () => new Response("something else");
    expect(yield* get(OTHER)).toMatchObject({
      status: 503,
      text: expect.stringContaining("This Loft cannot get microsandbox"),
    });
  }).pipe(Effect.scoped, Effect.provideContext(services)),
);
