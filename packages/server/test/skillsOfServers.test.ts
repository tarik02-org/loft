import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { ProjectId } from "@loft/domain/Project";
import { resolve } from "@loft/domain/Settings";
import { ZoneId } from "@loft/domain/Zone";
import type { McpChange, McpConnection } from "@loft/mcp/McpConnection";
import { McpUnreachable } from "@loft/mcp/McpError";
import type { McpError } from "@loft/mcp/McpError";
import type { McpSkill } from "@loft/mcp/McpSkills";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import { serveHere } from "@loft/utils/testing/serveHere";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { McpServers } from "../src/mcp/McpServers.ts";
import { Projects } from "../src/projects/Projects.ts";
import { CalledSkillStore } from "../src/skills/CalledSkillStore.ts";
import { CalledSkillStoreTest } from "../src/skills/CalledSkillStoreTest.ts";
import { ServerSkills } from "../src/skills/ServerSkills.ts";
import { makeServerSkills } from "../src/skills/ServerSkillsLive.ts";
import { equippedOf } from "./support/equipped.ts";
import { manifest } from "./support/fakes/manifest.ts";
import { serveSkills } from "./support/fakes/skillServer.ts";
import { makeServersHere } from "./support/kits/serversHere.ts";

const zoneId = ZoneId.make("a-zone");
const NOWHERE = "http://127.0.0.1:9/mcp";
/** Projects by how usual servers are there. */
const [usual, silent] = [ProjectId.make("usual"), ProjectId.make("silent")];
const link = (server: string, name = "forms") => `[$${server}/${name}](loft:skill/${server}/${name})`;

const Around = Layer.mergeAll(
  CalledSkillStoreTest,
  NodeCrypto.layer,
  Layer.mock(Projects, {
    equipped: (id) =>
      Effect.sync(() => {
        const source = { kind: "project" as const, id, name: id };
        const settings = resolve([{ source, settings: { equipment: { "mcp/*": id === silent ? "off" : "demand" } } }]);
        const equipped = equippedOf(id, { settings });
        return { ...equipped, view: { ...equipped.view, zoneId } };
      }),
  }),
);

/** The skills of MCP servers, which are real ones of the test, and what was called of them in projects. */
const makeHere = Effect.gen(function* () {
  const { add, start } = yield* makeServersHere();
  const { servers } = yield* start;
  const context = yield* Layer.build(
    Layer.effect(ServerSkills, makeServerSkills()).pipe(
      Layer.provideMerge(Around),
      Layer.provide(Layer.succeed(McpServers, servers)),
    ),
  );
  const [skills, store] = [Context.get(context, ServerSkills), Context.get(context, CalledSkillStore)];
  return {
    skills,
    add: (url: string, name?: string) => Effect.map(add(url, name === undefined ? {} : { name }), (one) => one.name),
    refusal: (message: string) => Effect.map(Effect.flip(skills.read(message)), ({ detail }) => detail),
    /** What a project has of them, by the paths of the files. */
    kept: Effect.fnUntraced(function* (id: ProjectId) {
      const files = yield* store.files(id);
      return Object.fromEntries(
        yield* Effect.forEach(files, (file) =>
          Effect.map(
            store.content(file),
            (bytes) => [`${file.server}/${file.name}/${file.path}`, new TextDecoder().decode(bytes)] as const,
          ),
        ),
      );
    }),
  };
});

it.live("reads what a message calls, and has the project keep it as it was then", () =>
  Effect.gen(function* () {
    const { skills, add, kept } = yield* makeHere;
    const files = {
      "forms/SKILL.md": manifest("forms"),
      "forms/references/GUIDE.md": "Use a pen.",
      "sums/SKILL.md": manifest("sums"),
    };
    const { url, reload } = yield* serveSkills(files);
    const name = yield* add(url, "tides");
    const call = `Please ${link(name)} this, and ${link(name)} again, with [$own](loft:skill/own)`;
    yield* skills.keep(usual, yield* skills.read(call));
    const first = yield* kept(usual);
    files["forms/SKILL.md"] = manifest("forms", "Then sing.");
    yield* reload;
    // What a server changes is nothing that somebody has chosen.
    const still = yield* kept(usual);
    yield* skills.keep(usual, yield* skills.read(call));
    expect(first).toEqual({
      "tides/forms/SKILL.md": manifest("forms"),
      "tides/forms/references/GUIDE.md": "Use a pen.",
    });
    expect(still).toEqual(first);
    expect((yield* kept(usual))["tides/forms/SKILL.md"]).toContain("Then sing.");
  }),
);

const start = (server: string, name = "forms") => `The skill ${name} of the MCP server ${server} could not be read. `;

it.live("refuses a message one of whose skills cannot be read, and says which one and why", () =>
  Effect.gen(function* () {
    const { add, refusal } = yield* makeHere;
    const many = Object.fromEntries(Array.from({ length: 501 }, (_, index) => [`many/${index}.txt`, "x"]));
    const { url } = yield* serveSkills({
      "forms/SKILL.md": manifest("forms"),
      "sly/SKILL.md": manifest("sly", "Do\u200Bit."),
      "many/SKILL.md": manifest("many"),
      ...many,
    });
    yield* add(url, "tides");
    yield* add(NOWHERE, "gone");
    const refusals = yield* Effect.forEach(
      [
        link("tides", "nothing"),
        link("nowhere"),
        link("tides", "sly"),
        link("tides", "many"),
        link("gone"),
        `${link("tides")} and ${link("tides", "nothing")}`,
      ],
      refusal,
    );
    expect(refusals).toEqual([
      `${start("tides", "nothing")}It has none that is called so.`,
      `${start("nowhere")}This server no longer exists.`,
      expect.stringContaining("hidden characters"),
      expect.stringContaining("500 is the most"),
      expect.stringContaining(start("gone")),
      `${start("tides", "nothing")}It has none that is called so.`,
    ]);
  }),
);

it.live("has a project keep none of a server that is turned off there", () =>
  Effect.gen(function* () {
    const { skills, add, kept } = yield* makeHere;
    const { url } = yield* serveSkills({ "forms/SKILL.md": manifest("forms") });
    const read = yield* skills.read(link(yield* add(url, "tides")));
    const refused = yield* Effect.flip(skills.keep(silent, read));
    expect(refused).toMatchObject({
      _tag: "Rejected",
      detail: "The skill forms is of the MCP server tides, which is turned off here.",
    });
    expect(yield* kept(silent)).toEqual({});
  }),
);

it.live("lists what a server has with clean words, and says why another one gives nothing", () =>
  Effect.gen(function* () {
    const { skills, add } = yield* makeHere;
    const { url } = yield* serveSkills({
      "forms/SKILL.md": "---\nname: forms\ndescription: Fills\u200B forms\u202E.\n---\nFill them.",
    });
    const wantsSignIn = yield* serveHere(
      Effect.succeed(HttpServerResponse.empty({ status: 401, headers: { "www-authenticate": "Bearer" } })),
    );
    const seen = yield* Effect.forEach([url, wantsSignIn, NOWHERE], (address) =>
      Effect.flatMap(add(address), skills.of),
    );
    expect(seen).toEqual([
      { skills: [{ name: "forms", description: "Fills forms." }], leftOut: 0, problem: null },
      { skills: [], leftOut: 0, problem: expect.objectContaining({ kind: "SignIn" }) },
      { skills: [], leftOut: 0, problem: expect.objectContaining({ kind: "Unreachable" }) },
    ]);
    expect(yield* Effect.flip(skills.of(McpServerName.make("none")))).toMatchObject({ _tag: "NotFound" });
  }),
);

const skillNamed = (name: string): McpSkill => ({
  uri: `skill://${name}/SKILL.md`,
  name,
  description: `Of ${name}.`,
  frontmatter: { name, description: `Of ${name}.` },
  files: [],
});

it.live("asks a server once for its list, and again when that has changed or could not be had", () =>
  Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<McpChange>();
    let asked = 0;
    let answer: Effect.Effect<Effect.Success<McpConnection["skills"]["list"]>, McpError> = Effect.succeed({
      skills: [skillNamed("tides")],
      leftOut: [],
    });
    // Of a connection there is only what a list takes.
    const connection = {
      skills: { list: Effect.suspend(() => ((asked += 1), answer)), read: () => Effect.die("Nothing is read") },
      changes: Stream.fromPubSub(changes),
    };
    const name = McpServerName.make("tides");
    const server = {
      name,
      title: name,
      at: atAddress(NOWHERE, true),
      signIn: { _tag: "None" },
      zones: onlyIn(zoneId),
    } as const;
    const skills = yield* makeServerSkills().pipe(
      Effect.provide(
        Layer.merge(
          Around,
          Layer.mock(McpServers, {
            list: Effect.succeed([server]),
            // SAFETY: nothing else of it is asked for here.
            connect: () => Effect.succeed(connection as unknown as McpConnection),
          }),
        ),
      ),
    );
    const namesNow = Effect.map(skills.of(name), (list) => list.skills.map((one) => one.name));
    const first = [yield* namesNow, yield* namesNow];
    const once = asked;
    const after = (change: string, isSo: (list: Effect.Success<ReturnType<typeof skills.of>>) => boolean) =>
      Effect.sync(() => PubSub.publishUnsafe(changes, "Resources")).pipe(
        Effect.andThen(skills.of(name)),
        // It is heard once somebody listens.
        waitUntil(change, isSo),
      );
    answer = Effect.succeed({ skills: [skillNamed("winds")], leftOut: [] });
    yield* after("the other list", (list) => list.skills.some((one) => one.name === "winds"));
    answer = Effect.fail(new McpUnreachable({ reason: { _tag: "Network" }, detail: "gone" }));
    yield* after("the list to be gone", ({ problem }) => problem !== null);
    answer = Effect.succeed({ skills: [skillNamed("tides")], leftOut: [] });
    // Nobody has to say that it can be had again.
    const back = yield* skills.of(name).pipe(waitUntil("the list to be back", ({ problem }) => problem === null));
    expect([once, first]).toEqual([1, [["tides"], ["tides"]]]);
    expect(back.skills.map((one) => one.name)).toEqual(["tides"]);
  }),
);
