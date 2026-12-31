import { expect, it } from "vite-plus/test";

import { isNoWork } from "../src/folders/noWork.ts";
import { traceOf, workOf } from "../src/folders/work.ts";

const deeds = (command: string, cwd?: string) =>
  (workOf("bash", { command, ...(cwd === undefined ? {} : { cwd }) })?.deeds ?? []).map(
    ({ kind, path }) => `${kind} ${path}`,
  );

it("tells work from a look, whatever it looks at", () => {
  for (const look of [
    "ls -la",
    "cat a.ts | grep -n 'x; rm y' | head -5",
    "git log --oneline -5 && git status 2>&1",
    "git -C /srv/api diff main > /dev/null",
    "cd /srv/api && rg TODO",
    "git worktree list",
  ]) {
    expect(deeds(look, "/srv/api")).toEqual([]);
  }
  for (const work of ["pnpm test", "echo x > a.txt", "ls; make", "for f in *; do rm $f; done", "git checkout main"]) {
    expect(deeds(work, "/srv/api")).toEqual(["run /srv/api"]);
  }
  // Nobody has said where it is.
  expect(deeds("pnpm test")).toEqual([]);
  expect(deeds("cd /srv/api && pnpm test")).toEqual([]);
});

it("finds where history is written, and where worktrees come and go", () => {
  expect(deeds("cd /srv/api && git add . && git commit -m 'a; b'")).toEqual(["commit /srv/api/."]);
  expect(deeds('git -C "/srv/my api" -c user.name=x push origin HEAD')).toEqual(["commit /srv/my api/."]);
  expect(deeds("git commit -qm x")).toEqual(["commit ."]);
  expect(deeds("cd ~/api; git worktree add -b topic ../api.topic main")).toEqual(["worktree ~/api/../api.topic"]);
  expect(deeds("git worktree add ../b -b topic", "/srv/api")).toEqual(["worktree /srv/api/../b", "run /srv/api"]);
  expect(deeds("git worktree remove --force /srv/b")).toEqual(["gone /srv/b"]);
  expect(deeds("cd /srv; cd a && cd b && git commit -m x")).toEqual(["commit /srv/a/b/."]);
  expect(deeds("cd /srv; (cd a && make); (cd b && git push); git commit -m x")).toEqual([
    "commit /srv/b/.",
    "commit /srv/.",
  ]);
  // What is written into a file is no command, and what a word asks for runs in a shell of its own.
  expect(deeds("cd /srv && cat > a.sh <<'EOF'\ncd /tmp\ngit push\nEOF\ngit commit -m x")).toEqual(["commit /srv/."]);
  expect(deeds("cd /srv; git tag $(cd api && git rev-parse HEAD); git push")).toEqual(["commit /srv/."]);
  expect(deeds("cd /srv/my\\ api && git push")).toEqual(["commit /srv/my api/."]);
  // Where that is only the shell knows.
  for (const unclear of ['cd "$DIR" && git commit -m x', "git worktree add $NEW", "cd $(mktemp -d) && git push"]) {
    expect(deeds(unclear)).toEqual([]);
  }
});

it("goes by files that are written, and by nothing on the server", () => {
  expect(workOf("edit", { at: "mac", path: "/w/a.ts" })).toEqual({
    at: "mac",
    deeds: [{ path: "/w/a.ts", kind: "file" }],
  });
  expect(workOf("write", { path: "src/a.ts" })?.at).toBeUndefined();
  for (const [name, input] of [
    ["read", { path: "/w/a.ts" }],
    ["write", { at: "workspace", path: "a.ts" }],
    ["bash", { at: "workspace", command: "git commit", cwd: "/x" }],
    ["write", undefined],
    ["search", { path: "/w" }],
  ] as const) {
    expect(workOf(name, input)).toBeUndefined();
  }
});

const bash = (command: string, more: Record<string, unknown> = {}) =>
  traceOf({ name: "bash", arguments: { command, ...more } });

const onFile = (name: string) => traceOf({ name, arguments: { at: "mac", path: "/w/a.ts" } });

it("finds the folders a command works in", () => {
  expect(bash("cd ~/work/loft && git status")?.paths).toEqual(["~/work/loft"]);
  expect(bash("ls; (cd 'my site'; make)", { cwd: "/srv/" })?.paths).toEqual(["/srv/", "/srv/my site"]);
  expect(bash('git -C "/a b" log', { at: "nimbus" })).toEqual({ at: "nimbus", paths: ["/a b"] });
  // Each from where the one before it has gone to, and back once the shell of its own is over.
  expect(bash("cd a && cd b && make", { cwd: "/srv" })?.paths).toEqual(["/srv", "/srv/a", "/srv/a/b"]);
  expect(bash("(cd a && make); (cd b && make); cd c", { cwd: "/srv" })?.paths).toEqual([
    "/srv",
    "/srv/a",
    "/srv/b",
    "/srv/c",
  ]);
  expect(bash("cd /srv; git -C a log; git -C b log")?.paths).toEqual(["/srv", "/srv/a", "/srv/b"]);
  // What only looks has been there too.
  expect(bash("cd /srv/api && rg TODO")?.paths).toEqual(["/srv/api"]);
  // Nothing says where these are.
  for (const command of ["ls", "echo cd /tmp", 'cd "$HOME/x"', "cd $(mktemp -d)", "abcd /tmp", 'cd "$DIR" && cd a']) {
    expect(bash(command)).toBeUndefined();
  }
  expect(bash("cd /x", { at: "workspace" })).toBeUndefined();
});

it("goes by the files an agent reads and changes too, but not by other tools", () => {
  for (const name of ["read", "write", "edit"]) {
    expect(onFile(name)).toEqual({ at: "mac", paths: ["/w/a.ts"] });
  }
  expect(onFile("attach")).toBeUndefined();
});

it("knows folders that are nobody's work", () => {
  const noWork = [
    "/",
    "/tmp/x",
    "/private/tmp/x",
    "/var/folders/ab/T/x",
    "/nix/store/abc",
    "/usr/local/src/a",
    "/etc/nginx",
    "/opt/homebrew",
    "/proc/1",
    "/dev/shm/a",
    "/home/mira",
    "/home/mira/.cache/a",
    "/home/mira/.npm/_cacache",
    "/home/mira/go/pkg/mod/a",
    "/home/mira/site/node_modules/a",
    "/home/mira/site/.git/hooks",
  ];
  const work = [
    "/home/mira/site",
    "/home/mira/tmp/site",
    "/home/mira/.config/nvim",
    "/home/mira/.local/share/chezmoi",
    "/srv/api",
    "/workspace",
    "/optics",
  ];
  expect(noWork.filter((path) => !isNoWork(path, "/home/mira"))).toEqual([]);
  expect(work.filter((path) => isNoWork(path, "/home/mira"))).toEqual([]);
  // A home folder may be in such a place itself.
  expect(isNoWork("/var/lib/loft/site", "/var/lib/loft")).toBe(false);
  expect(isNoWork("C:/Windows/System32", "C:/Users/mira")).toBe(true);
  expect(isNoWork("C:/Users/mira/site", "C:/Users/mira")).toBe(false);
});

it("takes no command for a look that it cannot read, and none of its words for a folder", () => {
  // In Bash both would only look, the second one somewhere else.
  for (const command of ["ls", "cd /w/other; cat a"]) {
    const input = { command, cwd: "/w/a", shell: "pwsh" };
    expect(workOf("bash", input)?.deeds).toEqual([{ path: "/w/a", kind: "run" }]);
    expect(traceOf({ name: "bash", arguments: input })?.paths).toEqual(["/w/a"]);
    expect(workOf("bash", { ...input, shell: "zsh" })).toBeUndefined();
  }
});
