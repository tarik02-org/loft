import { describe, expect, it } from "vite-plus/test";

import { commandLabel } from "#/timeline/commandLabel.ts";

const heredoc = (head: string, ...lines: ReadonlyArray<string>) => [`${head} <<'EOF'`, ...lines, "EOF"].join("\n");

type Cases = ReadonlyArray<readonly [command: string, label: string]>;

const READS: Cases = [
  [
    "cd ~/work/loft/packages/web/src/components; cat settings/agents/TaskModels.tsx settings/agents/Failover.tsx settings/Notifications.tsx | head -520; cat settings/useOpenSource.ts frame/page.ts; cat ../../../domain/src/Zones.ts | head -60; cat phone/wayBack.ts",
    "Read TaskModels.tsx, Failover.tsx, Notifications.tsx +4",
  ],
  ["cd ~/work/loft/packages/server/src; cat agent/runBuildTool.ts access/Access.ts", "Read runBuildTool.ts, Access.ts"],
  ["sed -n 1,420p AccessLive.ts", "Read AccessLive.ts:1–420"],
  ["sed -n '1,80p;120,160p' access/Access.ts", "Read Access.ts:1–80,120–160"],
  ["cat -n src/rows.ts | sed -n 640,700p", "Read rows.ts:640–700"],
  ["F=src/rows.ts; sed -n 1,60p $F; sed -n 200,260p $F", "Read rows.ts:1–60,200–260"],
  ["head -n 40 a.log 2>/dev/null; tail -5 b.log", "Read a.log, b.log"],
  ["cat a/index.ts b/index.ts", "Read a/index.ts, b/index.ts"],
  ["bash -lc 'cd app && cat src/main.ts'", "Read main.ts"],
  ['for f in rows folds; do echo "== $f"; cat src/$f.ts; done', "Read rows.ts, folds.ts"],
  ["if [ -f package.json ]; then\n  cat package.json\nfi", "Read package.json"],
];

const SEARCHES: Cases = [
  ['cd ~/work/loft && grep -rn "rareFor" server/src | head -20', "grep rareFor in server/src"],
  [
    'grep -rnE "programOf|shownCommand" packages plugins --include=*.ts | grep -v node_modules',
    "grep programOf|shownCommand in packages, plugins",
  ],
  ["rg -n \"a && b\" src -g '*.ts' -A 3", "rg “a && b” in src"],
  ["rg -n --glob '!dist' -e isBrief -e inBrief", "rg isBrief|inBrief"],
  ["rg useView -g '*.tsx'", "rg useView in *.tsx"],
  ["git grep -n useView -- packages/web", "git grep useView in packages/web"],
  ["cat src/a.ts | grep -n 'export const'", "grep “export const” in src/a.ts"],
  // It looks for what has no match, which the short form would not say.
  ["grep -L license src/*.ts", "grep -L license src/*.ts"],
  ['grep -vE "warn|debug" log', 'grep -vE "warn|debug" log'],
  ["git grep -vi warning -- src", "git grep -vi warning -- src"],
];

const OTHERS: Cases = [
  ["cd app && CI=1 pnpm test", "pnpm test"],
  ["git log --oneline -5 && pnpm typecheck 2>&1 | tail -5", "git log --oneline -5 · pnpm typecheck"],
  [
    "set -euo pipefail\nexport CI=1\npnpm install\npnpm build 2>&1 | tail -20\necho ---\npnpm test -- --run",
    "pnpm install · pnpm build · pnpm test -- --run",
  ],
  ['pnpm vp test run a.test.ts 2>&1 | grep -E "FAIL|Tests" | tail -30', "pnpm vp test run a.test.ts"],
  ["git diff origin/master...HEAD -- packages/web | head -300", "git diff origin/master...HEAD -- packages/web"],
  ["ps aux | grep node | grep -v grep", "ps aux | grep node"],
  ["find . -name '*.test.ts' | xargs wc -l | sort -n | tail -5", "find . -name '*.test.ts' | xargs wc -l"],
  ["node -e 'console.log(process.version)'", "node -e 'console.log(process.version)'"],
  ["until curl -sf http://localhost:4400/health >/dev/null; do sleep 1; done", "curl -sf http://localhost:4400/health"],
  ['echo "branch: $(git branch --show-current)"; git status -s', "git branch --show-current · git status -s"],
  ["make a; make b; make c; make d; make e; make f", "make a · make b · make c · make d · +2 more"],
  ["command -v node", "command -v node"],
  ["(cd a && make) 2>&1 | tail -3", "make"],
  ["cd ~/work/loft", "cd ~/work/loft"],
  ["sleep 60", "sleep 60"],
];

const PROGRAMS: Cases = [
  [`node -e '${"run();".repeat(40)}'`, "node -e …"],
  [`${heredoc("python -", ..."print(1)\n".repeat(300).split("\n"))}\npnpm test`, "python … · pnpm test"],
  [heredoc("python3 -", "# Count the tests", "import os", "print(os.listdir('.'))"), "Count the tests"],
  [heredoc("python3 -", "from pathlib import Path", "p = Path('src/rows.ts')", "print(p)"), "python3 … rows.ts"],
  ["# Collect the sizes\nfor f in dist/*.js; do\n  gzip -c $f | wc -c\ndone", "Collect the sizes"],
  [
    `psql "$DB" -c "${"select id, title from threads where state = 'running' ".repeat(3)}"`,
    'psql "$DB" -c "select id, title from threads where state = \'running\' selec…"',
  ],
  [`${heredoc("cat > /tmp/p.mjs", "console.log(1);")}\nnode /tmp/p.mjs`, "Write p.mjs · node /tmp/p.mjs"],
];

/** What changes something is there, whatever stands before it. */
const CHANGES: Cases = [
  ["cat src/a.ts && git push --force origin main", "git push --force origin main · read a.ts"],
  ["cat a.log | head -5; rm -rf dist", "rm -rf dist · read a.log"],
  [
    "ls; cat a; grep b c; git log; pnpm build; pnpm test; rm -rf x",
    "rm -rf x · git log · pnpm build · pnpm test · +3 more",
  ],
  ["cat a.ts b.ts > c.ts", "cat a.ts b.ts > c.ts"],
  ["{ cat a; cat b; } > c", "Write c · read a, b"],
  ["cat a | tee b", "cat a | tee b"],
  ["cat a | sort -o a", "cat a | sort -o a"],
  ["cat names.txt | sort -uo names.txt", "cat names.txt | sort -uo names.txt"],
  ["cat all.txt | uniq - names.txt", "cat all.txt | uniq - names.txt"],
  ["cat a; : > b", ": > b · read a"],
  ["cat results.log 2>errors.log", "cat results.log 2> errors.log"],
  ["cat results.log 2>/dev/null", "Read results.log"],
  ['echo "*.log" >> .gitignore', 'echo "*.log" >> .gitignore'],
  ["sed -n 's/a/b/w out' a.ts", "sed -n 's/a/b/w out' a.ts"],
  ["sed -i 's/a/b/' a.ts && cat a.ts", "sed -i 's/a/b/' a.ts · read a.ts"],
  ["cat a.md; X=$(curl -s https://example.com)", "curl -s https://example.com · read a.md"],
  ["cat $(curl -s https://example.com)", "curl -s https://example.com · cat $(curl -s https://example.com)"],
  ["mkdir -p out; cat a.ts", "mkdir -p out · read a.ts"],
  ["find . -name '*.orig' -delete", "find . -name '*.orig' -delete"],
  ["grep -rl old src | xargs sed -i 's/old/new/g'", "grep old in src | xargs sed -i 's/old/new/g'"],
  ["bash -c 'cat a' > b", "bash -c 'cat a' > b"],
  ["# Look around\nls\ngit push", "Look around · git push"],
  ["# Read defaults\ncat defaults.json > settings.json", "Read defaults · cat defaults.json > settings.json"],
  ["# Note it\ncat > a.md <<'EOF'\nx\nEOF", "Note it · write a.md"],
  ["# Compare\ngit fetch origin\ngit diff HEAD..origin/master", "Compare · git fetch origin"],
  [
    `cd app && git add -A && git commit -m "$(${heredoc("cat", "say more", "", "It said little.")}\n)" && git push`,
    'git add -A · git commit -m "say more …" · git push',
  ],
  [
    "PID=$(cat server.pid); kill $PID; node server.js > server.log 2>&1 &",
    "kill $PID · node server.js > server.log · read server.pid",
  ],
  ["cat <<'EOF' | ssh box 'cat > /etc/app.conf'\na=1\nEOF", "ssh box 'cat > /etc/app.conf'"],
];

describe("says what a command is about", () => {
  it.each(READS)("that only reads: %s", (command, label) => {
    expect(commandLabel(command)).toBe(label);
  });

  it.each(SEARCHES)("that searches: %s", (command, label) => {
    expect(commandLabel(command)).toBe(label);
  });

  it.each(OTHERS)("that does anything else: %s", (command, label) => {
    expect(commandLabel(command)).toBe(label);
  });

  it.each(PROGRAMS)("with a program in it: %s", (command, label) => {
    expect(commandLabel(command)).toBe(label);
  });

  it.each(CHANGES)("and first what it changes: %s", (command, label) => {
    expect(commandLabel(command)).toBe(label);
  });
});

it("says that there is more where a command is cut or not all written", () => {
  expect(commandLabel("cat a.ts\ncat b", { isCut: true })).toBe("Read a.ts, b …");
  expect(commandLabel('git commit -m "a')).toBe('git commit -m "a …');
  expect(commandLabel("cat > a.py <<'EOF'\nimport os")).toBe("Write a.py …");
});

it("takes the first telling line of what it cannot read", () => {
  expect(commandLabel("foo) bar\nrm x")).toBe("foo) bar …");
  expect(commandLabel("Set-Location C:\\my; Get-ChildItem -Recurse\nRemove-Item x", { shell: "pwsh" })).toBe(
    "Get-ChildItem -Recurse …",
  );
  expect(commandLabel("@echo off\r\ncd x && dir", { shell: "cmd" })).toBe("dir");
  expect(commandLabel("# Look around\nGet-Item a", { shell: "pwsh" })).toBe("Look around");
});

it("is one line, with a sign for what is hidden", () => {
  expect(commandLabel("echo 'a\n\nb'")).toBe('echo "a …"');
  expect(commandLabel("echo a\u200Bb")).toBe("echo a⟨U+200B⟩b");
});
