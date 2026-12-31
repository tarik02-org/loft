// @module-tag database
import { FILES } from "@loft/domain/PluginBuild";
import { Notices } from "@loft/domain/Licenses";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Base64 from "effect/encoding/Base64";
import { expect, it } from "@effect/vitest";

import { pluginFile } from "./support/kits/pluginFiles.ts";
import { makeMachine, setUpAsking } from "./support/loft/apiServer.ts";

const encodeNotices = Schema.encodeEffect(Notices);
const SHELLS = { name: "shells", version: "1.2.3", license: "ISC", texts: ["Take as many shells as you like."] };

it.live("tells the terms of Loft, and of what others made that is in it or in a plugin that was added", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    yield* Effect.addFinalizer(() => machine.dispose);
    const server = yield* machine.start();
    yield* Effect.addFinalizer(() => server.stop);
    const { ask, exitOf } = yield* setUpAsking(server);

    const before = yield* ask("licenses.list");
    expect(before.loft).toContain("MIT License");
    expect(before.others).toContainEqual({ name: "QuickJS-ng", version: "", license: "MIT" });
    const quickJs = yield* ask("licenses.read", { name: "QuickJS-ng", version: "" });
    expect(quickJs.texts.join("\n")).toContain("Fabrice Bellard");

    const file = yield* pluginFile({ more: { [FILES.notices]: yield* encodeNotices([SHELLS]) } });
    const { hash } = yield* ask("plugins.open", { file: Base64.encode(file) });
    yield* ask("plugins.take", { build: hash });
    const { texts, ...listed } = SHELLS;
    expect((yield* ask("licenses.list")).others).toContainEqual(listed);
    expect(yield* ask("licenses.read", { name: "shells", version: "1.2.3" })).toEqual({ ...listed, texts });
    expect(JSON.stringify(yield* exitOf("licenses.read", { name: "pearls", version: "" }))).toContain("NotFound");
  }),
);
