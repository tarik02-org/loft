// @module-tag database
import { APART_PATH } from "@loft/domain/apart";
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import { CraftRpcs } from "@loft/plugin-crafts/CraftRpcs";
import { craftsPlugin } from "@loft/plugin-crafts/server/plugin";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { forFile } from "./support/forFile.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";
import { askPlugin } from "./support/loft/openPage.ts";

// With a whole Loft: which file an agent means is worked out from its environments and folders, and what a browser is told
// of the empty page is said by the route.

const machine = await forFile(makeMachine);
const server = await forFile(machine.start(WITH_LOCAL, { plugins: [craftsPlugin] }));
const headers = await forFile(
  Effect.map(
    server.request("POST /api/auth/setup", { body: { secret: server.setupSecret() ?? "", password: PASSWORD } }),
    (answered) => ({ cookie: cookieOf(answered) }),
  ),
);
const loft = await forFile(server.loft(headers));
const crafts = await forFile(askPlugin(server.host, headers, "crafts", CraftRpcs));

const show = (input: object) => `! crafts__show ${JSON.stringify({ title: "Tides", ...input })}`;
const bash = (command: string, at?: string) => `! bash ${JSON.stringify({ command, at })}`;

it.live("shows a file of a folder there and one that the project keeps, and none from anywhere else", () =>
  Effect.gen(function* () {
    const zones = yield* loft["zones.list"]();
    const environment = yield* localAs(loft, { name: "here", zones: onlyIn(...zones.map(({ id }) => id)) });
    const folder = `/tmp/loft-crafts-${crypto.randomUUID()}`;
    const project = yield* loft["projects.create"]({
      parentId: null,
      name: "Harbor",
      settings: {},
    });
    yield* loft["projects.equip"]({ projectId: project.id, attach: [environment.id] });
    const say = (...calls: ReadonlyArray<string>) =>
      loft["threads.start"]({
        place: { projectId: project.id },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: calls.join("\nthen "), attachmentIds: [] },
      });
    const list = crafts.list({ projectId: project.id });
    yield* Effect.acquireRelease(
      say(
        bash(
          `mkdir -p ${folder}/img && cd ${folder} && echo '<svg/>' > img/a.svg && echo '<img src="img/a.svg">' > a.html`,
        ),
        bash("echo '<p>kept</p>' > b.html", "workspace"),
        show({ path: "b.html", at: "workspace" }),
      ),
      () => Effect.ignore(say(bash(`rm -r ${folder} ${folder}-outside.html`))),
    );
    const [kept] = yield* list.pipe(waitUntil("the one that is kept", (all) => all.length === 1));
    expect(kept).toMatchObject({ file: { place: null, path: "/workspace/b.html" }, versions: [{ number: 1 }] });

    const added = yield* loft["folders.add"]({ projectId: project.id, environmentId: environment.id, path: folder });
    yield* say(show({ path: "a.html" }));
    const [there] = yield* list.pipe(waitUntil("the one of the folder", (all) => all.length === 2));
    const file = { place: { _tag: "Repository", repositoryId: added.id }, path: "a.html" } as const;
    expect(there?.file).toEqual(file);
    const page = yield* crafts.page({ projectId: project.id, file, version: 1 });
    expect(page).toContain(`<img src="data:image/svg+xml;base64,`);

    const { id } = yield* say(
      bash(`echo '<p>no</p>' > ${folder}-outside.html`),
      show({ path: `${folder}-outside.html` }),
    );
    yield* machine.sql((sql) =>
      sql`
        SELECT 1 FROM turns o JOIN branches b ON b.id = o.branch_id WHERE b.thread_id = ${id} AND o.ended_at IS NOT NULL
      `.pipe(waitUntil("the end of that", (ended) => ended.length > 0)),
    );
    expect(yield* list).toHaveLength(2);
  }).pipe(Effect.scoped),
);

const get = (as: Record<string, string>) =>
  Effect.promise(() => fetch(`http://${server.host}${APART_PATH}`, { headers: as }));

it.live("gives an empty page to who is signed in, which nobody else may frame, and which loads nothing", () =>
  Effect.gen(function* () {
    expect((yield* get({})).status).toBe(401);
    const answered = yield* get(headers);
    expect(answered.status).toBe(200);
    const policy = (answered.headers.get("content-security-policy") ?? "").split("; ");
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy).toContain("form-action 'none'");
    // Without the origin of Loft, whoever opens it, and however.
    expect(policy.find((one) => one.startsWith("sandbox"))?.split(" ")).not.toContain("allow-same-origin");
    expect(policy.join(" ")).not.toMatch(/https?:|\*/);
  }),
);
