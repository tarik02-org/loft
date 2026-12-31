import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import MISSING from "./missing.sh" with { type: "text" };

const FIT = {
  uname: '[ "$1" = -s ] && echo Linux || echo x86_64',
  id: '[ "$1" = -un ] && echo kim || echo 1000',
  getconf: "echo glibc 2.28",
  systemctl: "exit 0",
  curl: "exit 0",
};

/** What is missing on a host with these programs alone. Whether it has KVM is as it is here. */
const missingWith = Effect.fnUntraced(function* (programs: Partial<typeof FIT>) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const folder = yield* fs.makeTempDirectoryScoped();
  yield* Effect.forEach(Object.entries(programs), ([name, script]) =>
    fs.writeFileString(`${folder}/${name}`, `#!/bin/sh\n${script}\n`, { mode: 0o755 }),
  );
  const env = { PATH: folder };
  const text = yield* spawner.string(ChildProcess.make("/bin/sh", ["-c", MISSING], { env, extendEnv: false }));
  return text.split("\n").filter((line) => line !== "" && !line.includes("/dev/kvm"));
});

layer(NodeServices.layer)("what is missing on a host for sandboxes", (it) => {
  it.effect.each([
    ["nothing", {}, []],
    ["Linux, and nothing else is asked", { uname: "echo FreeBSD", curl: "exit 1" }, ["Linux"]],
    ["the command to run there, for a Mac", { uname: "echo Darwin" }, [expect.stringContaining("Another server")]],
    ["another processor", { uname: '[ "$1" = -s ] && echo Linux || echo riscv64' }, ["an x86_64 or arm64 processor"]],
    ["a normal user", { id: '[ "$1" = -un ] && echo root || echo 0' }, ["a user other than root"]],
    ["a newer glibc", { getconf: "echo glibc 2.27" }, ["glibc 2.28 or newer"]],
    ["glibc at all, as on Alpine", { getconf: "exit 1" }, ["glibc 2.28 or newer"]],
    ["systemd that runs for the user", { systemctl: "exit 1" }, ["systemd for kim"]],
  ] as const)("is %s", ([, other, missing]) =>
    Effect.gen(function* () {
      expect(yield* missingWith({ ...FIT, ...other })).toEqual(missing);
    }),
  );

  it.effect("is all of that together, where nothing is there", () =>
    Effect.gen(function* () {
      const { uname, id } = FIT;
      expect(yield* missingWith({ uname, id })).toEqual(["glibc 2.28 or newer", "systemd for kim", "curl"]);
    }),
  );
});
