// @module-tag database
import * as Effect from "effect/Effect";
import { LOOK } from "@loft/domain/testing/look";
import { OwnThemeId } from "@loft/domain/Theme";
import type { Theme } from "@loft/domain/Theme";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const look = LOOK;
const make = (name: string): Theme => ({ id: OwnThemeId.make(crypto.randomUUID()), name, base: "loft", look });

const machine = await forFile(makeMachine);
const server = await forFile(machine.start());
await forFile(
  server.request("POST /api/auth/setup", { body: { secret: server.setupSecret() ?? "", password: PASSWORD } }),
);
const headers = await forFile(
  Effect.gen(function* () {
    return { cookie: cookieOf(yield* signIn(server)) };
  }),
);

const ask = (tag: string, payload: unknown, as: Record<string, string> = headers) =>
  server.request("POST /api/rpc", { headers: as, body: { tag, payload } });

it.live("is only for who is signed in", () =>
  Effect.gen(function* () {
    const { status, text } = yield* ask("themes.appearance", undefined, {});
    expect(status === 200 ? text : "refused").not.toContain("revision");
    expect((yield* ask("themes.appearance", undefined)).text).toContain('"revision"');
  }),
);

it.live.each([
  ["a color that is styles", { ...look, light: { ...look.light, accent: "red; } body { display: none" } }],
  ["a size out of range", { ...look, size: 400 }],
  ["a font that is more than a name", { ...look, font: "x, url(https://evil.example)" }],
] as const)("refuses %s, whoever sends it", ([_what, bad]) =>
  Effect.gen(function* () {
    yield* ask("themes.change", { save: [{ ...make("Bad"), look: bad }], remove: [] });
    expect((yield* ask("themes.appearance", undefined)).text).toContain('"themes":[]');
  }),
);

it.live("lets nobody write over one that everybody has", () =>
  Effect.gen(function* () {
    yield* ask("themes.change", { save: [{ ...make("Bad"), id: "loft" }], remove: [] });
    expect((yield* ask("themes.appearance", undefined)).text).toContain('"themes":[]');
  }),
);
