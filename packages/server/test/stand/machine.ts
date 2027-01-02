import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { freePort } from "../support/localServer.ts";

/** A machine for agents: an SSH server of the stand's own, which lets one key in and has a folder for its home. */
export const makeMachine = Effect.fn("makeMachine")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const sh = (script: string) =>
    spawner.string(ChildProcess.make("bash", ["-euc", script], { cwd: folder, extendEnv: true }));
  yield* fs.makeDirectory(`${folder}/home`, { recursive: true });
  const port = yield* freePort;

  yield* sh(`ssh-keygen -q -t ed25519 -N "" -C "" -f host; ssh-keygen -q -t ed25519 -N "" -C "" -f login`);
  yield* fs.writeFileString(
    `${folder}/sshd_config`,
    [
      `Port ${port}`,
      "ListenAddress 127.0.0.1",
      `HostKey ${folder}/host`,
      `AuthorizedKeysFile ${folder}/login.pub`,
      `PidFile ${folder}/pid`,
      `SetEnv HOME=${folder}/home`,
      "StrictModes no",
      "UsePAM no",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
      "MaxStartups 100",
      "MaxSessions 100",
    ].join("\n"),
  );
  const sshd = (yield* sh("command -v sshd || echo /usr/sbin/sshd")).trim();
  yield* spawner.spawn(
    ChildProcess.make(sshd, ["-D", "-f", `${folder}/sshd_config`, "-E", `${folder}/log`], { extendEnv: true }),
  );

  return { port, privateKey: yield* fs.readFileString(`${folder}/login`), home: `${folder}/home` };
});
export type Machine = Effect.Success<ReturnType<typeof makeMachine>>;
