import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitUntil } from "@loft/domain/testing/waiting";
import { makeRepository, serveGit } from "@loft/utils/testing/gitServer";
import { serveHere } from "@loft/utils/testing/serveHere";
import { afterEach, expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { repositories, resetForge } from "../src/testing/fakeForge.ts";
import { TOKEN, makeClonesHere } from "./clonesHere.ts";

afterEach(resetForge);

/** A repository that a host has, for who sends the password. */
const served = Effect.fnUntraced(function* (options: Parameters<typeof serveGit>[1] = {}) {
  const repository = yield* makeRepository();
  yield* repository.commit({ "tides.md": "High at six" });
  const server = yield* serveGit(repository, options);
  return { ...server, address: new URL(server.url).origin };
});
/** How often somebody began to clone from there. */
const begun = ({ seen }: { readonly seen: ReadonlyArray<{ readonly path: string }> }) =>
  seen.filter(({ path }) => path.endsWith("/info/refs")).length;

layer(NodeServices.layer, { excludeTestServices: true })("cloning into a folder", (it) => {
  it.effect("signs in as the account, whose token is nowhere to be found then", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      // It would keep whatever has worked.
      yield* here.write(".gitconfig", "[credential]\n\thelper = store\n");
      const server = yield* served({ password: TOKEN });
      yield* here.account(server.address);
      const told = yield* here.clone(server.url);
      const config = yield* here.text("work/tides/.git/config");
      const shown = [config, JSON.stringify(told), ...here.started.flatMap(({ argv }) => argv)].join("\n");
      expect(told.at(-1)).toEqual({ _tag: "Cloned", path: `${here.folder}/tides` });
      expect(yield* here.text("work/tides/tides.md")).toBe("High at six");
      expect(config).toContain(`url = ${server.url}`);
      expect(shown).not.toContain(TOKEN);
      expect(yield* here.isThere(".git-credentials")).toBe(false);
      expect(yield* here.left).toEqual(["tides"]);
    }),
  );

  it.effect("knows the branches of a private one, and has all of them with the chosen one checked out", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const repository = yield* makeRepository();
      yield* repository.commit({ "tides.md": "High at six" });
      yield* repository.git("branch", "summer/timetable");
      yield* repository.commit({ "tides.md": "High at seven" });
      const server = yield* serveGit(repository, { password: TOKEN });
      yield* here.account(new URL(server.url).origin);
      const branches = ["main", "summer/timetable"];
      expect(yield* here.branches(server.url)).toEqual({ main: "main", branches, tags: [] });
      expect(here.started.flatMap(({ argv }) => argv).join("\n")).not.toContain(TOKEN);
      yield* here.clone(server.url, "tides", "summer/timetable");
      yield* here.clone(server.url, "other");
      expect(yield* here.text("work/tides/tides.md")).toBe("High at six");
      expect(yield* here.text("work/tides/.git/HEAD")).toBe("ref: refs/heads/summer/timetable\n");
      expect(yield* here.text("work/tides/.git/packed-refs")).toMatch(/origin\/main[^]*origin\/summer\/timetable/);
      expect(yield* here.text("work/other/tides.md")).toBe("High at seven");
      const nowhere = yield* Effect.flip(here.clone(server.url, "winter", "winter"));
      expect(nowhere.message).toContain("winter not found");
      expect((yield* here.left).toSorted()).toEqual(["other", "tides"]);
    }),
  );

  it.effect("signs in as git does there, where there is no account", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const server = yield* served({ password: "of-mira" });
      yield* here.write(".gitconfig", "[credential]\n\thelper = store\n");
      yield* here.write(".git-credentials", `${server.address.replace("//", "//mira:of-mira@")}\n`);
      yield* here.clone(server.url);
      expect(yield* here.text("work/tides/tides.md")).toBe("High at six");
    }),
  );

  it.effect("sends the token to no other port of the host, and to none that it leads to", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const [own, other] = [yield* served({ password: TOKEN }), yield* served({ password: TOKEN })];
      yield* here.account(own.address);
      yield* Effect.flip(here.clone(other.url));
      const leading = yield* serveHere(
        Effect.map(HttpServerRequest.HttpServerRequest, ({ url }) =>
          HttpServerResponse.redirect(`${other.address}${url}`),
        ),
      );
      yield* here.account(leading);
      const before = other.seen.length;
      yield* Effect.flip(here.clone(`${leading}/skills.git`, "led"));
      expect(before).toBeGreaterThan(0);
      expect(other.seen.length).toBeGreaterThan(before);
      expect(other.seen.filter(({ authorization }) => authorization !== undefined)).toEqual([]);
    }),
  );

  it.effect("leaves nothing where it fails, and says why in the words of git, without the token", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const server = yield* served({ password: "another one", wrong: 500 });
      yield* here.account(server.address);
      const refused = yield* Effect.flip(here.clone(server.url));
      const nowhere = yield* Effect.flip(here.clone(`${(yield* served()).address}/nowhere.git`));
      expect(refused.message).toContain("500");
      expect(refused.message).not.toContain(TOKEN);
      expect(nowhere).toMatchObject({ reason: "NotFound" });
      expect(nowhere.message).toMatch(/^127\.0\.0\.1 has no nowhere, or does not show it to /);
      expect(yield* here.left).toEqual([]);
    }),
  );

  it.effect("says for the branches too that the host shows no such repository", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const hidden = yield* served({ password: "another one" });
      expect(yield* Effect.flip(here.branches(hidden.url))).toMatchObject({ reason: "NotFound" });
      expect(yield* Effect.flip(here.branches(`${(yield* served()).address}/nowhere.git`))).toMatchObject({
        reason: "NotFound",
      });
    }),
  );

  it.effect("makes the folders above that are missing, once all is there, and none in place of a file", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const server = yield* served();
      const into = `${here.folder}/of mine/new`;
      yield* Effect.flip(here.clone(`${server.address}/nowhere.git`, "tides", undefined, into));
      expect(yield* here.left).toEqual([]);
      const told = yield* here.clone(server.url, "tides", undefined, into);
      expect(told.at(-1)).toEqual({ _tag: "Cloned", path: `${into}/tides` });
      expect(yield* here.text("work/of mine/new/tides/tides.md")).toBe("High at six");
      expect(yield* here.left).toEqual(["of mine"]);
      yield* here.write("work/letters", "Dear");
      const blocked = yield* Effect.flip(here.clone(server.url, "tides", undefined, `${here.folder}/letters/new`));
      expect(blocked).toMatchObject({ reason: "Taken", detail: `${here.folder}/letters is a file and no folder.` });
    }),
  );

  it.effect("touches nothing that has the name already, and knows the same repository again", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const server = yield* served();
      yield* here.clone(server.url);
      yield* here.write("work/tides/tides.md", "Mine");
      yield* here.make("work/boats");
      const same = yield* Effect.flip(here.clone(server.url));
      const other = yield* Effect.flip(here.clone(`${server.address}/another.git`));
      const plain = yield* Effect.flip(here.clone(server.url, "boats"));
      expect([same, other, plain]).toMatchObject([{ reason: "Same" }, { reason: "Taken" }, { reason: "Taken" }]);
      expect(yield* here.text("work/tides/tides.md")).toBe("Mine");
      expect((yield* here.left).toSorted()).toEqual(["boats", "tides"]);
    }),
  );

  it.effect("clears away what one left that was cut off, and takes any name", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const server = yield* served();
      yield* here.make("work/.-my tides.loft-clone/objects");
      yield* here.clone(server.url, "-my tides");
      expect(yield* here.text("work/-my tides/tides.md")).toBe("High at six");
      expect(yield* here.left).toEqual(["-my tides"]);
    }),
  );

  it.effect("goes on when nobody listens any more, and is one for all who ask for it", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const server = yield* served();
      yield* Stream.runHead(here.clones.clone(here.wanted(server.url)));
      yield* here.isThere("work/tides/tides.md").pipe(waitUntil("the folder", (is) => is));
      expect(begun(server)).toBe(1);
      const both = [here.clone(server.url, "boats"), here.clone(server.url, "boats")];
      const told = yield* Effect.all(both, { concurrency: "unbounded" });
      const cloned = { _tag: "Cloned", path: `${here.folder}/boats` };
      expect(told.map((all) => all.at(-1))).toEqual([cloned, cloned]);
      expect(begun(server)).toBe(2);
    }),
  );

  it.effect("says last that it is there, also to who is slow to listen", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const server = yield* served();
      const told = yield* here.clones.clone(here.wanted(server.url)).pipe(
        // At its first word, until another one has heard that it is over.
        Stream.tap((step) => (step._tag === "Works" && step.what === null ? here.clone(server.url) : Effect.void)),
        Stream.runCollect,
      );
      expect(told.map(({ _tag }) => _tag).indexOf("Cloned")).toBe(told.length - 1);
    }),
  );
});

layer(NodeServices.layer)("what can be cloned", (it) => {
  it.effect("is what the accounts have, the last changed first, and nothing of one that is off", () =>
    Effect.gen(function* () {
      const here = yield* makeClonesHere();
      const accounts = [yield* here.account("https://forge.example"), yield* here.account("https://forge.example")];
      for (const [repository, isPublic] of [
        ["acme/tides", false],
        ["acme/boats", true],
      ] as const) {
        const url = `https://forge.example/${repository}`;
        repositories.set(repository, { repository, url, clone: `${url}.git`, isPublic });
      }
      const { repositories: all, problems } = yield* here.clones.cloneable;
      expect(problems).toEqual([]);
      expect(all.map(({ remote, isPublic }) => [remote, isPublic])).toEqual([
        ["https://forge.example/acme/boats.git", true],
        ["https://forge.example/acme/tides.git", false],
      ]);
      for (const { id } of accounts) {
        here.off.add(id);
      }
      expect((yield* here.clones.cloneable).repositories).toEqual([]);
    }),
  );
});
