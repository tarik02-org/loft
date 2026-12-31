import { makeRepository, serveGit } from "@loft/utils/testing/gitServer";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { agentHere, localHere, TerminalsHere } from "./support/kits/terminalsHere.ts";

// What Git does in commands of agents where a host wants a login, and Loft has tools for that host. That a question is
// noticed where Git still asks one is in `questionsAtTerminals.test.ts`.

const USE = "Use `repos__pull`: it's all of them.";
const PASSWORD = "good";
const ALONE = "unset GIT_ASKPASS SSH_ASKPASS; export HOME=$PWD GIT_CONFIG_NOSYSTEM=1 LC_ALL=C";
const helper = (name: string) => `'!f() { echo username=${name}; echo password=${PASSWORD}; }; f'`;
const ASKPASS = `printf '#!/bin/sh\\ncase $1 in User*) echo asked ;; *) echo ${PASSWORD} ;; esac\\n' > ask; chmod +x ask`;

const hostWith = Effect.fnUntraced(function* (password?: string) {
  const repository = yield* makeRepository();
  yield* repository.commit({ "tides.txt": "high" });
  const { url, seen } = yield* serveGit(repository, password === undefined ? {} : { password });
  const { origin, host } = new URL(url);
  const here = yield* localHere;
  const { run } = yield* agentHere();
  return {
    url,
    origin,
    host,
    /** Who came with a login that is good. */
    cameIn: () => [
      ...new Set(
        seen.flatMap(({ authorization }) => {
          const [name = "", password_] = Buffer.from(authorization?.replace("Basic ", "") ?? "", "base64")
            .toString()
            .split(":");
          return password_ === PASSWORD ? [name] : [];
        }),
      ),
    ],
    git: (command: string, uses = [{ address: `${origin}/`, use: USE }]) =>
      run(here, `${ALONE}\n${command}`, { cwd: here.cwd, timeout: 20, uses }),
  };
});

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("Git without a login", (it) => {
  it.effect("ends at once with what to use there, and the command goes on", () =>
    Effect.gen(function* () {
      const { url, git } = yield* hostWith(PASSWORD);
      const { text, isError } = yield* git(`git ls-remote ${url} | tail -3; echo "went on"`);
      expect(isError).toBe(false);
      expect(text).toContain(USE);
      expect(text).toContain("went on");
      expect(text).not.toContain("Username for");
    }).pipe(Effect.scoped),
  );

  it.effect("says so too where another program has started it, or a submodule needs it", () =>
    Effect.gen(function* () {
      const { url, git } = yield* hostWith(PASSWORD);
      const { text } = yield* git(
        [
          `git init -q sea && cd sea`,
          `git config -f .gitmodules submodule.tides.path tides`,
          `git config -f .gitmodules submodule.tides.url ${url}`,
          `git update-index --add --cacheinfo 160000,1111111111111111111111111111111111111111,tides`,
          `git submodule update --init 2>&1 | sed 's/^/submodule: /'`,
          // As npm and Composer do.
          `GIT_ASKPASS=echo git ls-remote ${url} 2>&1 | sed 's/^/npm: /'`,
        ].join("\n"),
      );
      expect(text).toContain(`submodule: ${USE}`);
      expect(text).toContain(`npm: ${USE}`);
    }).pipe(Effect.scoped),
  );

  it.effect("still reads what everybody may, and asks where Loft has nothing for the host", () =>
    Effect.gen(function* () {
      const open = yield* hostWith();
      const closed = yield* hostWith(PASSWORD);
      const all = yield* open.git(`git ls-remote ${open.url}`);
      const other = yield* closed.git(`GIT_TERMINAL_PROMPT=0 git ls-remote ${closed.url}`, [
        { address: "https://known.example", use: USE },
      ]);
      expect(all.text).toContain("refs/heads/main");
      expect(other.text).toContain("could not read Username");
      expect(other.text).not.toContain(USE);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    [
      "a helper with the command",
      "command",
      (at) => `git -c credential.helper=${helper("command")} ls-remote ${at.url}`,
    ],
    [
      "a helper with the command for this host",
      "command",
      (at) => `git -c credential.${at.origin}.helper=${helper("command")} ls-remote ${at.url}`,
    ],
    [
      "a helper with a clone",
      "command",
      (at) => `git clone -c credential.helper=${helper("command")} ${at.url} app && cd app && git fetch`,
    ],
    [
      "a helper beside what Loft says",
      "variable",
      (at) =>
        `n=$GIT_CONFIG_COUNT; export GIT_CONFIG_COUNT=$((n + 1)) GIT_CONFIG_KEY_$n=credential.helper GIT_CONFIG_VALUE_$n=${helper("variable")}; git ls-remote ${at.url}`,
    ],
    [
      "a helper of the environment",
      "own",
      (at) => `git config --global credential.helper ${helper("own")}; git ls-remote ${at.url}`,
    ],
    [
      "a store",
      "stored",
      (at) =>
        `git config --global credential.helper store; echo "http://stored:${PASSWORD}@${at.host.replace(":", "%3a")}" > .git-credentials; git ls-remote ${at.url}`,
    ],
    ["a login in the address", "address", (at) => `git ls-remote ${at.url.replace("//", `//address:${PASSWORD}@`)}`],
    [
      "~/.netrc",
      "netrc",
      (at) => `echo "machine 127.0.0.1 login netrc password ${PASSWORD}" > .netrc; git ls-remote ${at.url}`,
    ],
    ["GIT_ASKPASS", "asked", (at) => `${ASKPASS}; GIT_ASKPASS=$PWD/ask git ls-remote ${at.url}`],
    ["core.askPass", "asked", (at) => `${ASKPASS}; git -c core.askPass="$PWD/ask" ls-remote ${at.url}`],
    ["SSH_ASKPASS", "asked", (at) => `${ASKPASS}; SSH_ASKPASS=$PWD/ask git ls-remote ${at.url}`],
  ] satisfies ReadonlyArray<readonly [string, string, (at: Record<"url" | "origin" | "host", string>) => string]>)(
    "leaves it to %s",
    ([, name, command]) =>
      Effect.gen(function* () {
        const at = yield* hostWith(PASSWORD);
        const { text } = yield* at.git(`${command(at)}; echo "ended with $?"`);
        expect(text).toContain("ended with 0");
        expect(text).not.toContain(USE);
        expect(at.cameIn()).toEqual([name]);
      }).pipe(Effect.scoped),
  );
});
