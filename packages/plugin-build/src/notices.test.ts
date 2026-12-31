import { Notices } from "@loft/domain/Licenses";
import { FILES } from "@loft/domain/PluginBuild";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { build } from "vite-plus";

import { buildPlugin } from "./buildPlugin.ts";
import { licensesIn, notedIn, noticesOf } from "./notices.ts";

const decodeNotices = Schema.decodeUnknownSync(Notices);

const TERMS = "Copyright (c) 2026 Mira\n\nTake as many shells as you like.";

/** Builds the example's half in the server with a package of somebody else in it, which is under this license. */
const withShells = Effect.fnUntraced(function* (license: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const here = (place: string) => path.fromFileUrl(new URL(place, import.meta.url));
  const folder = yield* fs.makeTempDirectoryScoped();
  yield* fs.copy(yield* here("../example"), folder, { overwrite: true });
  // It takes far longer to build than the other, and nothing here is about it.
  yield* fs.remove(path.join(folder, "src/web"), { recursive: true });
  yield* fs.symlink(yield* here("../node_modules"), path.join(folder, "node_modules"));
  const shells = path.join(folder, "src/server/node_modules/shells");
  yield* fs.makeDirectory(shells, { recursive: true });
  const about = `{ "name": "shells", "version": "1.2.3", "type": "module", "main": "index.js", "license": "${license}" }`;
  yield* fs.writeFileString(path.join(shells, "package.json"), about);
  yield* fs.writeFileString(path.join(shells, "index.js"), 'export const shells = ["cowrie", "conch"];');
  yield* fs.writeFileString(path.join(shells, "LICENSE"), TERMS);
  yield* fs.writeFileString(path.join(shells, "NOTICE"), "Found by Mira at Odesa");
  yield* fs.makeDirectory(path.join(shells, "THIRD_PARTY_NOTICES"));
  yield* fs.writeFileString(path.join(shells, "THIRD_PARTY_NOTICES/sand.txt"), "Some sand is by Kim");
  yield* fs.writeFileString(path.join(shells, "license-check.js"), "");
  const code = path.join(folder, "src/server/plugin.ts");
  const own = yield* fs.readFileString(code);
  yield* fs.writeFileString(code, `import { shells } from "shells";\nglobalThis.shells = shells;\n${own}`);
  const { file } = yield* buildPlugin(folder, yield* here("../node_modules"));
  const texts = new Map<string, string>();
  yield* Stream.succeed(file).pipe(
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.runForEach(({ header, body }) =>
      Effect.map(Stream.mkString(Stream.decodeText(body)), (text) => texts.set(header.path, text)),
    ),
  );
  return texts;
}, Effect.provide(NodeServices.layer));

it.live("brings the terms of what others wrote along with their code", () =>
  Effect.gen(function* () {
    const files = yield* withShells("(MIT AND Apache-2.0)");
    expect(files.get(FILES.server)).toContain("cowrie");
    expect(decodeNotices(files.get(FILES.notices))).toContainEqual({
      name: "shells",
      version: "1.2.3",
      license: "MIT AND Apache-2.0",
      texts: [TERMS, "Found by Mira at Odesa", "Some sand is by Kim"],
    });
  }),
);

it.live("builds nothing with code that may not be passed on, or that says nothing of it, and says whose it is", () =>
  Effect.gen(function* () {
    const failure = yield* Effect.flip(withShells("SEE LICENSE IN LICENSE"));
    expect(failure.message).toContain("shells is under SEE LICENSE IN LICENSE");
    expect((yield* Effect.flip(withShells(""))).message).toContain("shells says nothing of its license");
  }),
);

it.live("gives a package without a text of its own the usual one, with who made it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    const about = { name: "shells", version: "1.2.3", license: "MIT", author: "Mira <mira@loft.test>" };
    yield* fs.writeFileString(`${folder}/package.json`, JSON.stringify(about));
    const noted = yield* notedIn(folder);
    expect(noted.about).toContain("https://www.npmjs.com/package/shells/v/1.2.3");
    expect(noted.texts).toHaveLength(1);
    expect(noted.texts[0]).toContain("Copyright (c) Mira\n");
    expect(noted.texts[0]).toContain("Permission is hereby granted, free of charge");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("notes whose fonts are in it, and whose style sheets as it is told", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    // Vite names files from its root, and that is not where it was started.
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const made = (name: string, files: Readonly<Record<string, string>>) =>
      Effect.gen(function* () {
        const folder = `${root}/node_modules/${name}`;
        yield* fs.makeDirectory(folder, { recursive: true });
        const about = JSON.stringify({ name, version: "1.0.0", license: "OFL-1.1" });
        for (const [file, text] of Object.entries({ "package.json": about, LICENSE: TERMS, ...files })) {
          yield* fs.writeFileString(`${folder}/${file}`, text);
        }
      });
    yield* made("wave", { "wave.woff2": "~".repeat(9000) });
    yield* made("foam", { "foam.css": "p { color: white }" });
    yield* fs.writeFileString(
      `${root}/page.css`,
      '@import "foam/foam.css"; @font-face { font-family: Wave; src: url("./node_modules/wave/wave.woff2") } p { font-family: Wave }',
    );
    yield* fs.writeFileString(`${root}/index.html`, '<link rel="stylesheet" href="/page.css">');
    yield* Effect.promise(() =>
      build({
        root,
        configFile: false,
        logLevel: "error",
        plugins: [licensesIn("page", [`${root}/node_modules/foam`])],
      }),
    );
    const noted = decodeNotices(yield* fs.readFileString(`${root}/dist/licenses-page`));
    expect(noted.map(({ name, texts }) => [name, texts])).toEqual([
      ["wave", [TERMS]],
      ["foam", [TERMS]],
    ]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it("says all of a thing at one place, and each text once", () => {
  const shells = { name: "shells", version: "1.2.3", license: "MIT", about: "From the beach", texts: ["Take them.\n"] };
  const pearls = { name: "@mira/pearls", version: "", license: "ISC", texts: [] };
  const notice = { ...shells, texts: ["Take them.", "Found by Mira."] };
  expect(noticesOf([shells, pearls, notice])).toBe(
    [
      "# Third-party notices\n",
      "## @mira/pearls\n\nISC\n",
      "## shells 1.2.3\n\nMIT\n\nFrom the beach\n\n~~~~text\nTake them.\n~~~~\n\n~~~~text\nFound by Mira.\n~~~~\n",
    ].join("\n"),
  );
});
