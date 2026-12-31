import * as Layer from "effect/Layer";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import { expect, it } from "@effect/vitest";

import { QuickJsVmLive } from "../src/scripts/QuickJsVmLive.ts";
import { ScriptVm } from "../src/scripts/ScriptVm.ts";
import type { Heard, ScriptEnd } from "../src/scripts/ScriptVm.ts";
import { forFile } from "./support/forFile.ts";

const runtime = await forFile(Layer.build(QuickJsVmLive));

/** Runs a script whose calls nobody answers. */
const ran = (code: string) =>
  Effect.provideContext(
    Effect.gen(function* () {
      const heard = yield* Queue.unbounded<Heard>();
      yield* (yield* ScriptVm).open({
        code,
        start: { seed: 1, startedAt: 1_800_000_000_000, tools: ["bash", "read"] },
        heard: (one) => {
          Queue.offerUnsafe(heard, one);
        },
      });
      const end = Queue.take(heard).pipe(
        Effect.map((one): ScriptEnd | undefined => (one._tag === "Ended" ? one.end : undefined)),
        Effect.repeat({ until: (one): one is ScriptEnd => one !== undefined }),
      );
      return yield* end;
    }).pipe(Effect.scoped),
    runtime,
  );
const valueOf = Effect.fnUntraced(function* (code: string) {
  const { isError, text = "null" } = yield* ran(`return JSON.stringify([${code}]);`);
  expect(text).not.toBe("null");
  expect({ isError, text }).toMatchObject({ isError: false });
  return JSON.parse(text);
});
const errorOf = Effect.fnUntraced(function* (code: string) {
  const { isError, text = "" } = yield* ran(code);
  expect(isError).toBe(true);
  return text;
});

it.live("has addresses and their parameters as in a browser", () =>
  Effect.gen(function* () {
    expect(
      yield* valueOf('new URL("../x?y=1", "http://a.b/c/d/e").href, new URL("https://a.b:81/c?q=1#h").host'),
    ).toEqual(["http://a.b/c/x?y=1", "a.b:81"]);
    expect(
      yield* valueOf(`(() => {
      const url = new URL("http://a.b/?q=1");
      url.searchParams.append("x", "é 1");
      url.searchParams.set("q", 2);
      const first = url.href;
      url.search = "?z=3";
      return [first, url.searchParams.get("z"), [...url.searchParams], url.searchParams === url.searchParams];
    })()`),
    ).toEqual([["http://a.b/?q=2&x=%C3%A9+1", "3", [["z", "3"]], true]]);
    expect(
      yield* valueOf(
        'String(new URLSearchParams({ a: "1 2", b: 3 })), String(new URLSearchParams([["a", "1"], ["a", "2"]])), new URLSearchParams("?a=1&b=%20x").get("b"), new URLSearchParams().size',
      ),
    ).toEqual(["a=1+2&b=3", "a=1&a=2", " x", 0]);
  }),
);

it.live("turns bytes into text and back as Node does", () =>
  Effect.gen(function* () {
    expect(
      yield* valueOf(`
      Buffer.from("hé").toString("base64"), Buffer.from("aMOp", "base64").toString(), Buffer.from("6869", "hex").toString("utf8"),
      Buffer.from("hi").toString("hex"), Buffer.from([255, 254]).toString("base64url"), Buffer.from("__4", "base64url").toString("hex"),
      Buffer.concat([Buffer.from("a"), Buffer.from("b")]).toString(), Buffer.byteLength("é"), Buffer.from("é", "latin1").length,
      Buffer.isBuffer(Buffer.alloc(2)), Buffer.from("abc").subarray(1).toString(), Buffer.from("a").equals(Buffer.from("a")),
      Buffer.from("a"), btoa("x"), atob("eA=="), Buffer.from("x".repeat(100000)).toString("base64").length
    `),
    ).toEqual(
      JSON.parse(
        JSON.stringify([
          Buffer.from("hé").toString("base64"),
          "hé",
          "hi",
          "6869",
          "__4",
          "fffe",
          "ab",
          2,
          1,
          true,
          "bc",
          true,
          Buffer.from("a"),
          "eA==",
          "x",
          Buffer.from("x".repeat(100_000)).toString("base64").length,
        ]),
      ),
    );
    expect(
      yield* valueOf('structuredClone({ a: new Map([[1, [2]]]) }).a.get(1), new TextEncoder().encode("é").length'),
    ).toEqual([[2], 2]);
  }),
);

it.live("prints a table", () =>
  Effect.gen(function* () {
    const { printed } = yield* ran('console.table([{ a: 1, b: "x" }, { a: 2, c: [3] }]); console.log("after");');
    expect(printed).toEqual(["(index)\ta\tb\tc\n0\t1\tx\t\n1\t2\t\t[3]", "after"]);
  }),
);

it.live("takes types, and lets a script have names of its own for what is there", () =>
  Effect.gen(function* () {
    const { text } = yield* ran(
      "interface A { n: number }\nconst console: A = { n: 1 };\nconst URL = (a: A): number => a.n + 1;\nreturn URL(console as A);",
    );
    expect(text).toBe("2");
  }),
);

it.live("says where a script failed, in what the model wrote", () =>
  Effect.gen(function* () {
    // Where the expression begins.
    expect(yield* errorOf("const a = {}; return a.b.c;")).toMatch(
      /^TypeError.*\n.*script:1:22\)\n> const a = .*\n {23}\^$/,
    );
    expect(yield* errorOf("const a = 1;\nconst b = ;")).toMatch(
      /SyntaxError.*\n.*script:2:11\n> const b = ;\n {12}\^/s,
    );
    const thrown = yield* errorOf('const f = () => { throw new Error("mine"); };\nf();');
    expect(thrown).toContain("Error: mine");
    expect(thrown).toContain("script:2:");
    expect(thrown).not.toContain("codemode.js");
  }),
);

it.live.each([
  ["setTimeout(() => {}, 1)", "no timers"],
  ['await fetch("https://a.b")', "no network"],
  ['const fs = require("fs")', "no Node"],
  ['import fs from "node:fs";\nfs.x()', "no `import`"],
  ['const fs = await import("fs")', "no Node"],
  ["export const a = 1;", "no `import`"],
  ["process.env.HOME", "no Node"],
  ["document.title", "no browser"],
  ['new Intl.NumberFormat("en")', "no `Intl`"],
  ["enum A { B }\nreturn A.B", "plain object"],
  ['await bash({ command: "ls" })', "`tools.bash`"],
  ["await tools.Reed({})", "does not exist"],
  ["JSON.parse({ sum: 1 })", "the value itself"],
] as const)("says what to write instead of %s", ([code, advice]) =>
  Effect.gen(function* () {
    expect(yield* errorOf(code)).toContain(advice);
  }),
);

it.live("holds arrays of bytes to the same limit of memory", () =>
  Effect.gen(function* () {
    expect(yield* errorOf("const all = []; for (;;) all.push(new Uint8Array(9e6).fill(1));")).toContain(
      "out of memory",
    );
    expect(yield* errorOf('const all = []; for (;;) all.push(Buffer.from("x".repeat(1e6)));')).toContain(
      "out of memory",
    );
  }),
);

it.live("has nothing of the server's variables, however far a script gets", () =>
  Effect.gen(function* () {
    expect(yield* valueOf("typeof process, typeof require, typeof globalThis.fullConsole")).toEqual([
      "undefined",
      "undefined",
      "function",
    ]);
  }),
);

it.live("runs no more than eight at once, and lets the next one in when one ends", () =>
  Effect.gen(function* () {
    const { before, after } = yield* Effect.provideContext(
      Effect.gen(function* () {
        const vm = yield* ScriptVm;
        let resting = 0;
        const open = vm.open({
          code: "await tools.read({})",
          start: { seed: 1, startedAt: 0, tools: ["read"] },
          heard: ({ _tag }) => {
            resting += _tag === "Rests" ? 1 : 0;
          },
        });
        const until = (count: number) =>
          Effect.sync(() => resting).pipe(waitUntil(`${count} scripts at rest`, (now) => now === count));
        const isDone = yield* Latch.make();
        yield* Effect.forkScoped(Effect.scoped(Effect.andThen(open, isDone.await)));
        yield* until(1);
        yield* Effect.forEach(Array.from({ length: 8 }), () => Effect.forkScoped(open));
        yield* until(8);
        // The ninth has to wait.
        const during = yield* Effect.sync(() => resting).pipe(stays((count) => count === 8));
        yield* isDone.open;
        yield* until(9);
        return { before: during, after: resting };
      }).pipe(Effect.scoped),
      runtime,
    );
    expect([before, after]).toEqual([8, 9]);
  }),
);
