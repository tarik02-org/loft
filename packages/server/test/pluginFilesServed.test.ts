// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { WEB_FOLDER, FILES, STYLES_FILE } from "@loft/domain/PluginBuild";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { pluginFile, TIDES } from "./support/kits/pluginFiles.ts";

const HALF = "export default () => {};".repeat(100);
const [NAME, PART] = ["tides-plugin-abcd1234.js", "tides-Chart-abcd1234.js"];
const PAGE = `<head><link data-inside crossorigin href="/assets/ebb-plugin-abcd1234.js" data-plugin="ebb"></head><div id="root"></div>`;
const CLASSES = Array.from({ length: 200 }, (_, at) => `mt-${at}`);

it.live("hands out the page with the halves that run, whose files are compressed and kept", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    const file = yield* pluginFile({
      releases: "mira/loft-tides",
      app: { web: [NAME] },
      more: {
        [`${WEB_FOLDER}${NAME}`]: HALF,
        [`${WEB_FOLDER}${PART}`]: "part",
        [FILES.classes]: JSON.stringify(["hidden"]),
      },
    });
    yield* fs.writeFile(`${folder}/tides.loft`, file);
    yield* fs.writeFileString(`${folder}/index.html`, PAGE);
    const css = "@theme { --spacing: 1px; } @layer utilities { @tailwind utilities; }";
    yield* fs.writeFileString(`${folder}/${STYLES_FILE}`, JSON.stringify({ css, classes: CLASSES }));

    const machine = yield* makeMachine;
    const server = yield* machine.start({ LOFT_WEB_DIR: folder, LOFT_PLUGINS_DIR: folder });
    const body = { secret: server.setupSecret(), password: PASSWORD };
    const cookie = cookieOf(yield* server.request("POST /api/auth/setup", { body }));
    const loft = yield* server.loft({ cookie });
    yield* loft["plugins.turn"]({ id: TIDES, isOn: true });
    yield* loft["plugins.watch"]().pipe(
      Stream.filter((infos) => infos.some(({ id, app }) => id === TIDES && app === `/assets/${NAME}`)),
      Stream.take(1),
      Stream.runDrain,
    );
    const get = Effect.fnUntraced(function* (path: string, headers: Record<string, string> = {}) {
      const answer = yield* Effect.promise(() =>
        fetch(`http://${server.host}${path}`, { headers: { "accept-encoding": "br", ...headers } }),
      );
      return {
        status: answer.status,
        encoding: answer.headers.get("content-encoding"),
        cached: answer.headers.get("cache-control"),
        etag: answer.headers.get("etag") ?? "",
        text: yield* Effect.promise(() => answer.text()),
      };
    });

    const page = yield* get("/threads/1", { accept: "text/html" });
    const links = [...page.text.matchAll(/<link [^>]*href="([^"]+)"/g)].map(([, at = ""]) => at);
    const [half, ofLoft, sheet = ""] = links;
    expect(ofLoft).toBe("/assets/ebb-plugin-abcd1234.js");
    expect(half).toBe(`/assets/${NAME}`);
    expect(page.text).toContain(`data-plugins="/assets/${NAME}"`);
    expect(page.text).toContain('data-in-place="tides"');
    const forever = { status: 200, cached: "public, max-age=31536000, immutable" };
    expect(yield* get(`/assets/${NAME}`)).toMatchObject({ ...forever, encoding: "br", text: HALF });
    expect(yield* get(`/assets/${PART}`)).toMatchObject({ ...forever, text: "part" });
    expect(yield* get(sheet)).toMatchObject({ ...forever, encoding: "br", text: expect.stringContaining(".hidden") });
    expect((yield* get("/assets/tides-Other-abcd1234.js")).status).toBe(404);

    // As in the page of another version of Loft, which has other classes.
    expect((yield* get(sheet.replace(/-\w{8}\.css/, "-00000000.css"))).cached).toBe("no-store");
    const again = (etag: string) => get("/threads/1", { accept: "text/html", "if-none-match": etag });
    expect(yield* again(page.etag)).toMatchObject({ status: 304, text: "" });
    yield* loft["plugins.turn"]({ id: TIDES, isOn: false });
    const without = yield* again(page.etag);
    expect(without).toMatchObject({ status: 200, text: PAGE });

    // For a page that stays open.
    const styles = yield* get(`/api/plugins/styles.css?of=${NAME}`, { cookie });
    expect(styles).toMatchObject({ status: 200, encoding: "br", text: expect.stringContaining(".hidden") });
    const same = yield* get(`/api/plugins/styles.css?of=${NAME}`, { cookie, "if-none-match": styles.etag });
    expect(same).toMatchObject({ status: 304, text: "" });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
