// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { AppReport } from "@loft/domain/Diagnostics";
import { mapsFor } from "@loft/plugin-build/sourceMaps";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { build } from "vite-plus";
import { beforeAll, expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import type { Server } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

/** A library that calls back, as `effect` has its files. */
const TIMBER = `export const eachPlank = (planks, use) => {
  for (const plank of planks) {
    use(plank);
  }
};
`;
const DOCK = `import { eachPlank } from "timber/saw/Saw";

export function moorBoat(boat) {
  eachPlank([boat], (plank) => {
    checkPlank(plank);
  });
}
class Harbour {
  open(boat) {
    moorBoat(boat);
  }
}
function checkPlank(plank) {
  if (plank === "rotten") {
    throw new Error("It would sink");
  }
}
globalThis.arrive = (boat) => {
  new Harbour().open(boat);
};
// A second use keeps the minifier from folding this frame into the callback.
globalThis.checkPlank = checkPlank;
`;

/** Builds a small app as the real one is built, and answers with the trace of an error in it, as a page has it. */
const makeApp = Effect.fnUntraced(function* (dock: string) {
  const fs = yield* FileSystem.FileSystem;
  const around = yield* fs.realPath(yield* fs.makeTempDirectory());
  const folder = `${around}/packages/harbour`;
  yield* fs.makeDirectory(`${folder}/src`, { recursive: true });
  yield* fs.makeDirectory(`${around}/node_modules/timber/dist/saw`, { recursive: true });
  yield* fs.writeFileString(
    `${around}/node_modules/timber/package.json`,
    JSON.stringify({ name: "timber", type: "module", exports: { "./*": "./dist/*.js" } }),
  );
  yield* fs.writeFileString(`${around}/node_modules/timber/dist/saw/Saw.js`, TIMBER);
  yield* fs.writeFileString(`${folder}/package.json`, JSON.stringify({ type: "module" }));
  yield* fs.writeFileString(`${folder}/index.html`, `<script type="module" src="/src/dock.js"></script>`);
  yield* fs.writeFileString(`${folder}/src/dock.js`, dock);
  yield* Effect.promise(() =>
    build({
      root: folder,
      configFile: false,
      logLevel: "error",
      build: {
        modulePreload: false,
        sourcemap: "hidden",
        rolldownOptions: { output: mapsFor(folder, "packages/harbour") },
      },
    }),
  );
  const web = `${folder}/dist`;
  const file = (yield* fs.readDirectory(`${web}/assets`)).find((name) => name.endsWith(".js")) ?? "";
  const code = yield* fs.readFileString(`${web}/assets/${file}`);
  yield* Effect.promise(() => import(/* @vite-ignore */ `${web}/assets/${file}`));
  const trace = yield* Effect.sync((): string => {
    try {
      // SAFETY: the module above has just put it there.
      (globalThis as unknown as { arrive: (boat: string) => void }).arrive("rotten");
      return "";
    } catch (error) {
      return error instanceof Error ? (error.stack ?? "") : "";
    }
  });
  const ofPage = trace.split("\n").filter((line) => !line.startsWith("    at ") || line.includes(web));
  return { web, file, code, trace: ofPage.join("\n").replaceAll(/\(.*?\/assets\//g, "(https://loft.example/assets/") };
});

const machine = await forFile(makeMachine);
const old = await forFile(makeApp(DOCK).pipe(Effect.provide(NodeServices.layer)));
const next = await forFile(
  makeApp(`${"// newer\n".repeat(7)}${DOCK}globalThis.isNew = true;\n`).pipe(Effect.provide(NodeServices.layer)),
);

beforeAll(() =>
  Effect.gen(function* () {
    const first = yield* machine.start({ LOFT_WEB_DIR: old.web });
    yield* first.request("POST /api/auth/setup", { body: { secret: first.setupSecret() ?? "", password: PASSWORD } });
    yield* first.stop;
  }),
);

/** What the server's log has of it. */
const kept = Effect.fnUntraced(function* (server: Server, message: string, fault: string) {
  const headers = { cookie: cookieOf(yield* signIn(server)) };
  const payload: AppReport = {
    logs: [{ at: Date.now(), level: "Warn", message, times: 1, fault }],
    measures: [],
    spans: [],
    dropped: 0,
  };
  yield* server.request("POST /api/rpc", { headers, body: { tag: "diagnostics.report", payload } });
  const lines = server.logged.find((entry) => entry.includes(message))?.split("\n") ?? [];
  return lines.slice(1).map((line) => line.trim());
});

/** As the code above has them; `new` is not in what is built. */
const NAMED = (later: number) => [
  "Error: It would sink",
  `at checkPlank (packages/harbour/src/dock.js:${15 + later}:15)`,
  `at packages/harbour/src/dock.js:${5 + later}:5`,
  "at eachPlank (timber/saw/Saw)",
  `at moorBoat (packages/harbour/src/dock.js:${4 + later}:3)`,
  `at Harbour.open (packages/harbour/src/dock.js:${10 + later}:5)`,
  `at globalThis.arrive (packages/harbour/src/dock.js:${19 + later}:17)`,
];

it.live("names the files and functions of a trace, of this version of the app and of the one before", () =>
  Effect.gen(function* () {
    expect(next.file).not.toBe(old.file);
    const server = yield* machine.start({ LOFT_WEB_DIR: next.web });
    yield* Effect.addFinalizer(() => server.stop);
    const caused = " {\n  [cause]: Error: Rain\n}";
    const named = NAMED(7).join("\n") + caused.replaceAll("\n  ", "\n");
    expect(yield* kept(server, "This one broke", `${next.trace}${caused}`)).toEqual(named.split("\n"));
    expect(yield* kept(server, "The old one broke", old.trace)).toEqual(NAMED(0));
  }),
);

it.live("leaves a line as it is where there is no map for it", () =>
  Effect.gen(function* () {
    const server = yield* machine.start({ LOFT_WEB_DIR: next.web });
    yield* Effect.addFinalizer(() => server.stop);
    const lines = [
      "Error: Gone",
      "at o (https://loft.example/assets/app-aaaa1111.js:4:41185)",
      "at Array.map (<anonymous>)",
    ];
    expect(yield* kept(server, "Of nobody", lines.join("\n    "))).toEqual(lines);
  }),
);

it.live("tells no browser of the maps", () =>
  Effect.sync(() => {
    expect(old.code).not.toContain("sourceMappingURL");
  }),
);
