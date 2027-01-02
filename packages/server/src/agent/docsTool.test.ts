import * as NodeServices from "@effect/platform-node/NodeServices";
import { CallId } from "@loft/domain/CallId";
import { answerOf } from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { expect, layer } from "@effect/vitest";

import { Site } from "../site/Site.ts";
import { makeSite } from "../site/SiteLive.ts";
import { OwnApp } from "../updates/OwnApp.ts";
import { makeDocsTool } from "./docsTool.ts";

const DOCS = {
  "index.md": "# All pages\n\n- [Tides](guide/tides.md)\n",
  "guide/tides.md":
    "# Tides\n\nWhen the water comes.\n\n## Read the table\n\n```sh\n# The harbour prints it\ntides --table\n```\n\nIt is by the pier.\n",
  "guide/boats.md": "# Boats\n\nWhen the boats come, and where the pier is.\n\n## Mooring\n\nBring a rope.\n",
};

/** The tool in a Loft that has these pages, or that came without any. */
const reading = Effect.fnUntraced(function* (docs: Readonly<Record<string, string>> | undefined) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFileString(`${folder}/secret.md`, "not for agents");
  for (const [name, text] of Object.entries(docs ?? {})) {
    yield* fs.makeDirectory(`${folder}/docs/guide`, { recursive: true });
    yield* fs.writeFileString(`${folder}/docs/${name}`, text);
  }
  const tool = yield* makeDocsTool().pipe(
    Effect.provide([
      Layer.mock(OwnApp, { root: () => (docs === undefined ? undefined : folder), name: () => undefined }),
      Layer.succeed(Site, makeSite({ origin: "https://loft.example", port: 4400 })),
    ]),
  );
  return (input: object) =>
    Effect.map(answerOf(tool, input, { callId: CallId.make("one"), resumes: () => false }), ({ output, isError }) => ({
      text: output.text,
      isError,
    }));
});

layer(NodeServices.layer)((it) => {
  it.effect("begins with all pages, and reads the one that is named in any way", () =>
    Effect.gen(function* () {
      const read = yield* reading(DOCS);
      expect(yield* read({})).toEqual({
        text: `The person sees this page at https://loft.example/docs/\n\n${DOCS["index.md"]}`,
        isError: false,
      });
      for (const page of [
        "guide/tides",
        "guide/tides.md",
        "/docs/guide/tides.md#read-the-table",
        "https://loft.example/docs/guide/tides",
      ]) {
        expect([page, (yield* read({ page })).text]).toEqual([
          page,
          `The person sees this page at https://loft.example/docs/guide/tides\n\n${DOCS["guide/tides.md"]}`,
        ]);
      }
    }),
  );

  it.effect("finds parts of pages by words, those that say most of them first", () =>
    Effect.gen(function* () {
      const read = yield* reading(DOCS);
      const { text } = yield* read({ words: "when does the TABLE hang by the pier" });
      expect(text.split("\n").map((line) => line.replace(/: .*/, ""))).toEqual([
        "- guide/tides, Tides › Read the table",
        "- guide/boats, Boats",
        "- guide/tides, Tides",
      ]);
      expect(text).toContain("tides --table");
      expect((yield* read({ page: "guide/boats", words: "boats" })).text).toMatch(/^- guide\/boats, Boats: /);
      expect((yield* read({ page: "index", words: "tides" })).text).toMatch(/^- index, All pages: /);
      expect(yield* read({ words: "submarine" })).toEqual({
        text: "No page says that. Without arguments you get the list of all pages.",
        isError: false,
      });
    }),
  );

  it.effect("has nothing else than the pages, and says so where there are none", () =>
    Effect.gen(function* () {
      const read = yield* reading(DOCS);
      for (const page of ["../secret", "guide/../../secret.md", "guide/waves"]) {
        const { text, isError } = yield* read({ page });
        expect([page, isError]).toEqual([page, true]);
        expect(text).toContain("There is no such page");
      }
      const without = yield* reading(undefined);
      expect(yield* without({})).toMatchObject({ isError: true, text: expect.stringContaining("no documentation") });
    }),
  );
});
