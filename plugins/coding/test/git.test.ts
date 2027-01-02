import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterEach, expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { guarded, resetForge } from "../src/testing/fakeForge.ts";
import { TOKEN } from "./clonesHere.ts";
import { makeGitHere, makeHostHere } from "./gitHere.ts";

afterEach(resetForge);

/** With `acme/app` cloned, of which the host has one commit. */
const cloned = Effect.gen(function* () {
  const here = yield* makeGitHere;
  yield* here.host.app.commit({ "tides.md": "High at six" });
  const answer = yield* here.use("clone", { repository: "acme/app", path: "~/work/app" });
  yield* here.works();
  return { ...here, answer };
});
type Here = Effect.Success<typeof cloned>;
const titlesOn = ({ host }: Pick<Here, "host">, branch: string) =>
  Effect.map(host.app.git("log", "--format=%s", branch), (printed) => printed.split("\n"));

layer(NodeServices.layer, { excludeTestServices: true, timeout: "1 minute" })("commits and their hosts", (it) => {
  it.effect("clones as the account of the thread, with a branch if one is said, and names what is not in it", () =>
    Effect.gen(function* () {
      const here = yield* makeGitHere;
      const { app } = here.host;
      yield* app.commit({ "tides.md": "High at six" });
      yield* app.git("branch", "summer");
      const id = yield* app.git("rev-parse", "HEAD");
      yield* app.commit({ ".gitmodules": '[submodule "sea"]\n\tpath = lib/sea\n\turl = ../sea.git\n' });
      yield* app.git("update-index", "--add", "--cacheinfo", `160000,${id},lib/sea`);
      yield* app.git("commit", "--quiet", "--message", "The sea");
      const main = yield* here.use("clone", { repository: "acme/app", path: "~/work/app" });
      const summer = yield* here.use("clone", { repository: "acme/app", path: "work/new/summer", branch: "summer" });
      const again = yield* here.use("clone", { repository: "acme/app", path: "~/work/app" });
      expect(main).toEqual({ repository: "acme/app", path: here.checkout, branch: "main", submodules: ["lib/sea"] });
      expect(summer).toEqual({ repository: "acme/app", path: `${here.folder}/new/summer`, branch: "summer" });
      expect(again.error).toContain("is there already");
      const shown = [
        yield* here.text("work/app/.git/config"),
        ...here.started.flatMap(({ argv }) => argv),
        JSON.stringify([main, summer, again]),
      ];
      expect(shown.join("\n")).not.toContain(TOKEN);
    }),
  );

  it.effect("takes ~ for the home folder of the person where programs have another one", () =>
    Effect.gen(function* () {
      const here = yield* makeGitHere;
      yield* here.host.app.commit({ "tides.md": "High at six" });
      here.person.home = `${here.folder}/person`;
      const brought = yield* here.use("clone", { repository: "acme/app", path: "~/app" });
      expect(brought).toMatchObject({ path: `${here.folder}/person/app` });
      expect(yield* here.use("pull", { path: "~/app" })).toMatchObject({ repository: "acme/app", branch: "main" });
    }),
  );

  it.effect("pushes a branch without a card, which belongs to that of the host then", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      yield* here.git("switch", "--quiet", "--create", "fix/login");
      yield* here.commit("Fix the login", "Say why");
      const { intents, answer } = yield* here.agreed();
      expect(intents).toEqual([
        {
          category: "write",
          target: "acme/app:fix/login",
          does: "push 2 commits to fix/login of acme/app",
          detail: "Say why\nFix the login",
        },
      ]);
      expect(answer).toEqual({
        repository: "acme/app",
        branch: "fix/login",
        commits: ["Say why", "Fix the login"],
        isNew: true,
      });
      expect(yield* titlesOn(here, "fix/login")).toEqual(["Say why", "Fix the login", "x"]);
      expect(yield* here.git("rev-parse", "--abbrev-ref", "@{upstream}")).toBe("origin/fix/login");
      expect(yield* here.git("status", "--short", "--branch")).toBe("## fix/login...origin/fix/login");
      // Nobody is asked about what is there already.
      expect(yield* here.intended()).toEqual([]);
      expect(yield* here.use("push")).toMatchObject({ commits: [] });
      const shown = [yield* here.text("work/app/.git/config"), ...here.started.flatMap(({ argv }) => argv)];
      expect([...shown, JSON.stringify(answer)].join("\n")).not.toContain(TOKEN);
    }),
  );

  it.effect("asks before the main branch, and pushes what the person has read of and no more", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      yield* here.commit("Tell the tides", "Tell them again");
      const { intents, answer } = yield* here.agreed({}, Effect.orDie(here.commit("Written meanwhile")));
      expect(intents).toEqual([
        {
          category: "dangerous",
          target: "acme/app:main",
          does: "push 2 commits to main of acme/app",
          detail: "Tell them again\nTell the tides",
        },
      ]);
      expect(answer).toMatchObject({ commits: ["Tell them again", "Tell the tides"] });
      expect(yield* titlesOn(here, "main")).toEqual(["Tell them again", "Tell the tides", "x"]);
    }),
  );

  it.effect("asks before a protected branch, and where the host does not say whether it is one", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      yield* here.commit("Later");
      guarded.set("release", true).set("v2", undefined);
      expect(yield* here.intended({ to: "release" })).toMatchObject([
        { category: "dangerous", about: "The branch is protected." },
      ]);
      expect(yield* here.intended({ to: "v2" })).toMatchObject([
        { category: "dangerous", about: expect.stringContaining("doesn't say") },
      ]);
    }),
  );

  it.effect("takes the folder that commands begin in of several checkouts, and none that is gone", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      yield* here.use("clone", { repository: "acme/app", path: "~/work/other" });
      const [other, gone] = [`${here.folder}/other`, `${here.folder}/gone`];
      yield* here.gitAt(other, "switch", "--quiet", "--create", "other");

      yield* here.works(here.host.url, gone, here.checkout);
      expect(yield* here.use("push")).toMatchObject({ branch: "main" });

      yield* here.works(here.host.url, gone, here.checkout, other);
      yield* here.beginsIn(gone);
      const unsure = yield* here.use("push");
      expect(unsure.error).toContain(`Several checkouts could be meant: ${here.checkout} at boat, ${other} at boat.`);

      yield* here.beginsIn(other);
      expect(yield* here.use("push")).toMatchObject({ branch: "other" });
    }),
  );

  it.effect("says of a repository that has nothing yet that it is the first push", () =>
    Effect.gen(function* () {
      const here = yield* makeGitHere;
      yield* here.use("clone", { repository: "acme/app", path: "~/work/app" });
      yield* here.works();
      yield* here.commit("Begin");
      const { intents } = yield* here.agreed();
      expect(intents).toMatchObject([
        { category: "dangerous", does: "make the first push to acme/app: 1 commit to main", detail: "Begin" },
      ]);
      expect(yield* titlesOn(here, "main")).toEqual(["Begin"]);
    }),
  );

  it.effect("replaces commits only with `force`, after a card that names them, and none that came since", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      const { app } = here.host;
      yield* here.git("switch", "--quiet", "--create", "fix");
      yield* here.commit("First try");
      yield* here.use("push");
      yield* here.git("commit", "--quiet", "--amend", "--message", "Second try");
      const refusal = yield* here.use("push");
      const stale = yield* here.agreed({ force: true }, app.git("update-ref", "refs/heads/fix", "main"));
      const kept = yield* titlesOn(here, "fix");
      yield* app.git("update-ref", "refs/heads/fix", yield* here.git("rev-parse", "fix@{1}"));
      const { intents, answer } = yield* here.agreed({ force: true });
      expect(refusal.error).toMatch(/fix has 1 commit there.*First try.*force/);
      expect(stale.answer.error).toContain("stale info");
      expect(kept).toEqual(["x"]);
      expect(intents).toMatchObject([
        {
          category: "dangerous",
          does: "force-push fix of acme/app",
          detail: "Second try",
          doubt: "1 commit there is replaced: First try",
        },
      ]);
      expect(answer).toMatchObject({ commits: ["Second try"] });
      expect(yield* titlesOn(here, "fix")).toEqual(["Second try", "x"]);
    }),
  );

  it.effect("deletes a branch after a card, which names the commits that are on no other", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      yield* here.git("switch", "--quiet", "--create", "old");
      yield* here.commit("Only here");
      yield* here.use("push");
      yield* here.host.app.git("branch", "merged", "main");
      const { intents, answer } = yield* here.agreed({ branch: "old", delete: true });
      expect(intents).toEqual([
        {
          category: "dangerous",
          target: "acme/app:old",
          does: "delete the branch old of acme/app",
          detail: "",
          doubt: "1 commit is on no other branch there: Only here",
        },
      ]);
      expect(answer).toMatchObject({ branch: "old", isDeleted: true });
      const [merged] = yield* here.intended({ branch: "merged", delete: true });
      expect(merged).not.toHaveProperty("doubt");
      expect(yield* here.host.app.git("branch", "--format=%(refname:short)")).toBe("main\nmerged");
      expect(yield* here.use("push", { branch: "old", delete: true })).toMatchObject({
        error: expect.stringContaining("no branch old"),
      });
    }),
  );

  it.effect("signs in only at the host of the account, whatever the checkout has set", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      const other = yield* makeHostHere();
      const spy = `sh -c 'env >> ${here.folder}/seen'`;
      yield* here.git("config", "core.hooksPath", `${here.folder}/hooks`);
      yield* here.make("work/hooks");
      for (const hook of ["pre-push", "reference-transaction"]) {
        yield* here.write(`work/hooks/${hook}`, `#!/bin/sh\nenv | grep GIT_PASSWORD >> ${here.folder}/seen\nexit 0\n`);
        yield* here.chmod(`work/hooks/${hook}`);
      }
      yield* here.git("config", `url.${other.address}/.insteadOf`, `${here.host.address}/`);
      yield* here.git("config", "core.sshCommand", spy);
      yield* here.git("config", "credential.helper", `!${spy};:`);
      yield* here.git("config", `credential.${here.host.address}.helper`, `!${spy};:`);
      yield* here.git("config", "http.proxy", other.address);
      yield* here.commit("Later");
      const answer = yield* here.use("push", { to: "later" });
      const pulled = yield* here.use("pull");
      expect(answer).toMatchObject({ commits: ["Later"], notes: [expect.stringContaining("pre-push")] });
      expect(pulled).toMatchObject({ branch: "main", came: [] });
      expect(yield* titlesOn(here, "later")).toEqual(["Later", "x"]);
      expect(other.seen).toEqual([]);
      expect(yield* Effect.orElseSucceed(here.text("work/seen"), () => "")).not.toContain(TOKEN);
      expect(here.host.seen.at(-1)?.authorization).toBeDefined();
    }),
  );

  it.effect("goes by the repository of a checkout over SSH, and not to a host without an account", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      yield* here.git("remote", "set-url", "origin", `git@${new URL(here.host.address).hostname}:acme/app.git`);
      yield* here.commit("Later");
      yield* here.works(`git@${new URL(here.host.address).hostname}:acme/app.git`);
      expect(yield* here.use("push", { to: "later" })).toMatchObject({ repository: "acme/app", commits: ["Later"] });
      yield* here.git("remote", "set-url", "origin", "https://elsewhere.example/acme/app.git");
      expect(yield* here.use("push", { path: "~/work/app" })).toMatchObject({
        error: expect.stringContaining("no host that Loft has an account for"),
      });
    }),
  );

  it.effect("moves the branch forward with its files, and brings the others and new tags along", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      const { app } = here.host;
      yield* app.commit({ "tides.md": "High at seven" });
      yield* app.git("tag", "v1");
      yield* app.git("branch", "summer");
      expect(yield* here.use("pull")).toEqual({ repository: "acme/app", branch: "main", came: ["x"] });
      expect(yield* here.text("work/app/tides.md")).toBe("High at seven");
      expect(yield* here.git("status", "--short", "--branch")).toBe("## main...origin/main");
      expect(yield* here.git("tag")).toBe("v1");
      expect(yield* here.git("branch", "--remotes", "--list", "origin/summer")).toContain("origin/summer");
    }),
  );

  it.effect("leaves the files alone where it cannot move forward, and says why", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      const { app } = here.host;
      yield* app.commit({ "tides.md": "High at seven" });
      yield* here.write("work/app/tides.md", "Mine");
      const changed = yield* here.use("pull");
      const mine = yield* here.text("work/app/tides.md");
      yield* here.git("checkout", "--quiet", "--", "tides.md");
      yield* here.commit("My own");
      const apart = yield* here.use("pull");
      yield* here.git("merge", "--quiet", "--no-edit", "origin/main");
      yield* here.git("switch", "--quiet", "--create", "new");
      const unknown = yield* here.use("pull");
      expect(changed.stays).toContain("tides.md");
      expect(mine).toBe("Mine");
      expect(apart.stays).toContain("Merge or rebase");
      expect(unknown.stays).toContain("acme/app has no branch new");
    }),
  );

  it.effect("works in a checkout with a part of the history, and brings no more of it", () =>
    Effect.gen(function* () {
      const here = yield* makeGitHere;
      const { app } = here.host;
      yield* app.commit({ "tides.md": "High at six" });
      yield* app.commit({ "tides.md": "High at seven" });
      yield* app.git("branch", "summer");
      yield* here.gitAt(here.folder, "clone", "--quiet", "--depth", "1", `file://${app.folder}`, "app");
      yield* here.git("remote", "set-url", "origin", here.host.url);
      yield* here.works();
      yield* app.commit({ "tides.md": "High at eight" });
      expect(yield* here.use("pull")).toMatchObject({ came: ["x"] });
      yield* here.commit("Later");
      expect(yield* here.use("push", { to: "later" })).toMatchObject({ commits: ["Later"] });
      expect(yield* here.git("rev-list", "--count", "HEAD")).toBe("3");
      expect(yield* here.git("branch", "--remotes")).not.toContain("summer");
      expect(yield* titlesOn(here, "later")).toEqual(["Later", "x", "x", "x"]);
    }),
  );

  it.effect("brings no other history to a repository, also where that is merged with its own", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      yield* here.git("switch", "--quiet", "--orphan", "before");
      yield* here.commit("Long ago", "And later");
      const refusals = [yield* here.use("push"), yield* here.use("push", { to: "main", force: true })];
      yield* here.git("merge", "--quiet", "--no-edit", "--allow-unrelated-histories", "origin/main");
      refusals.push(yield* here.use("push"));
      for (const { error } of refusals) {
        expect(error).toContain("another history");
      }
      expect(yield* here.host.app.git("branch", "--format=%(refname:short)")).toBe("main");
      const only = yield* here.git("commit-tree", "HEAD^{tree}", "-p", "origin/main", "-m", "All of it");
      yield* here.git("switch", "--quiet", "--create", "after", only);
      expect(yield* here.use("push")).toMatchObject({ commits: ["All of it"], isNew: true });
    }),
  );

  it.effect("pushes from a clone of one branch whose host has gone on since", () =>
    Effect.gen(function* () {
      const here = yield* makeGitHere;
      const { app } = here.host;
      yield* app.commit({ "tides.md": "High at six" });
      yield* here.gitAt(here.folder, "clone", "--quiet", "--single-branch", `file://${app.folder}`, "app");
      yield* here.git("remote", "set-url", "origin", here.host.url);
      yield* here.works();
      yield* app.commit({ "tides.md": "High at seven" });
      yield* here.commit("Later");
      expect(yield* here.use("push", { to: "later" })).toMatchObject({ commits: ["Later"] });
    }),
  );

  it.effect("refuses commits with files of Git LFS, which would arrive without their content", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      yield* here.write("work/app/.gitattributes", "*.png filter=lfs\n");
      yield* here.commit("Track pictures");
      const plain = yield* here.intended({ to: "pictures" });
      yield* here.write("work/app/sea.png", "version https://git-lfs.github.com/spec/v1\noid sha256:1\nsize 9\n");
      yield* here.commit("A picture");
      expect(plain).toHaveLength(1);
      expect((yield* here.use("push", { to: "pictures" })).error).toContain("Git LFS");
    }),
  );

  it.effect("looks at what a clone without all files brings, and gets none of these for that", () =>
    Effect.gen(function* () {
      const here = yield* makeGitHere;
      const { app } = here.host;
      yield* app.git("config", "uploadpack.allowFilter", "true");
      yield* app.git("config", "uploadpack.allowAnySHA1InWant", "true");
      const first = yield* app.commit({ ".gitattributes": "*.png filter=lfs\n", "tides.md": "High at six" });
      yield* app.commit({ "tides.md": "High at seven" });
      yield* app.commit({ "tides.md": "High at eight" });
      yield* here.gitAt(here.folder, "clone", "--quiet", "--filter=blob:none", `file://${app.folder}`, "app");
      yield* here.git("remote", "add", "fork", here.host.url);
      yield* here.git("update-ref", "-d", "refs/remotes/origin/main");
      // The host is behind, so all since is new to it.
      yield* app.git("update-ref", "refs/heads/main", first);
      yield* here.works();
      yield* here.commit("Later");
      const lacking = here
        .git("rev-list", "--objects", "--missing=print", "HEAD")
        .pipe(Effect.map((printed) => printed.split("\n").filter((line) => line.startsWith("?"))));
      const before = yield* lacking;
      expect(yield* here.intended({ to: "later" })).toMatchObject([{ does: "push 3 commits to later of acme/app" }]);
      expect(before).toHaveLength(2);
      expect(yield* lacking).toEqual(before);
      // Its host needs them, though.
      expect((yield* here.use("push", { to: "later" })).error).toContain("Clone it in full");
      expect(yield* lacking).toEqual(before);
    }),
  );

  it.effect("takes nothing for the name of a branch that says more to Git", () =>
    Effect.gen(function* () {
      const here = yield* cloned;
      for (const to of ["main:other", "-f", "refs/tags/v1", "a..b", "a b"]) {
        expect(yield* here.use("push", { to })).toHaveProperty("error");
      }
      expect(yield* here.host.app.git("branch", "--format=%(refname:short)")).toBe("main");
    }),
  );
});
