import { expect, it } from "vite-plus/test";

import { commandKind, programOf, shownCommand } from "#/timeline/commandProgram.ts";

const programs = (commands: ReadonlyArray<string>) => commands.map((command) => programOf(command));

it("names the program that a command is about, past what only leads up to it", () => {
  expect(programs(["pnpm test", "./scripts/run.sh --all", '"/opt/my tools/bin/check" -v'])).toEqual([
    "pnpm",
    "run.sh",
    "check",
  ]);
  expect(programs(["cd app && CI=1 pnpm test", "set -euo pipefail\npnpm check", "cd /x || exit 1; make"])).toEqual([
    "pnpm",
    "pnpm",
    "make",
  ]);
  expect(programs(["# See what changed\ngit log", "[ -f a ] && cat a", "source env.sh; pytest"])).toEqual([
    "git",
    "cat",
    "pytest",
  ]);
  expect(
    programs(["sudo -u www nginx -t", "timeout -k 5 60 cargo test", "env A=1 node a.js", "time go build"]),
  ).toEqual(["nginx", "cargo", "node", "go"]);
  expect(programs(["bash -lc 'cd x && yarn'", "nohup node server.js > log 2>&1 &", 'rg "a && b" src'])).toEqual([
    "yarn",
    "node",
    "rg",
  ]);
});

it("is told nothing by what only looks like a command", () => {
  const heredoc = "cat > notes.md <<'EOF'\ndon't run; make this\nEOF\npnpm test";
  expect(programs([heredoc, "[[ -f a && -f b ]] && cat a", "PID=`cat pid`; kill $PID", "! grep x f"])).toEqual([
    "cat",
    "cat",
    undefined,
    "grep",
  ]);
  // As it is while an agent still writes it.
  expect(programs(["cd app && pnpm run 'te", 'git commit -m "a'])).toEqual(["pnpm", "git"]);
});

it("names what does little only where nothing else follows", () => {
  expect(programs(["echo a && ls", "mkdir -p a; echo done", "echo a > file && ls", "echo a | tee b"])).toEqual([
    "ls",
    "mkdir",
    "echo",
    "echo",
  ]);
});

it("names none where no single program says what a command does", () => {
  const unclear = [
    "",
    "for i in 1 2; do curl $i; done",
    "if true; then ls; fi",
    "(cd a && make)",
    "$TOOL run",
    "sleep 5 && curl a",
    "PID=$(cat pid); kill $PID",
    "run() { ls; }; run",
  ];
  expect(programs(unclear)).toEqual(unclear.map(() => undefined));
});

it("shows a command without the shell that only passes it on, and nothing hidden in it", () => {
  expect(shownCommand("  ls -la ")).toBe("ls -la");
  expect(shownCommand("bash -lc 'cd x && yarn'")).toBe("cd x && yarn");
  expect(shownCommand('sh -c "echo \\"a\\""')).toBe('echo "a"');
  // What it gets beside the script may change what that does.
  expect(shownCommand("sh -c 'echo $1' x y")).toBe("sh -c 'echo $1' x y");
  for (const more of ["bash -c 'ls' | cat", "A=1 bash -c 'ls'", "time bash -c 'ls'", "bash -c 'ls' &"]) {
    expect(shownCommand(more)).toBe(more);
  }
  expect(shownCommand("echo a\u200Bb")).toBe("echo a⟨U+200B⟩b");
});

it("reads no command of a shell that is not like Bash", () => {
  const command = "bash -c 'ls'";
  expect([programOf(command, "zsh"), shownCommand(command, "/bin/zsh")]).toEqual(["ls", "ls"]);
  expect([programOf(command, "pwsh"), shownCommand(command, "pwsh")]).toEqual([undefined, command]);
});

const kinds = (commands: ReadonlyArray<string>) => commands.map((command) => commandKind(command));

it("tells commands for Git and those that look whether all is well from any other", () => {
  expect(new Set(kinds(["git status", "cd app && git diff | cat", "sudo -u me git push"]))).toEqual(new Set(["git"]));
  expect(
    new Set(
      kinds([
        "pnpm test",
        "pnpm --filter web run test:page",
        "npx vitest run a.test.ts",
        "npx --yes vp check",
        "pnpm --filter web exec vp test run a.test.ts",
        "docker exec web pytest",
        "go test ./...",
        "cargo clippy",
        "cd app && pnpm typecheck 2>&1 | tail -5",
        "node --test",
        "./node_modules/.bin/eslint .",
      ]),
    ),
  ).toEqual(new Set(["test"]));
  expect(
    new Set(
      kinds([
        "ls test",
        "cat check",
        "pnpm install",
        "pnpm exec vp build",
        "npx",
        "node server.ts --lint",
        "for f in *; do test $f; done",
      ]),
    ),
  ).toEqual(new Set(["command"]));
  expect(commandKind("git status", "powershell")).toBe("command");
});
