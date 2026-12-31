import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { programHere } from "@loft/domain/testing/programHere";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Random from "effect/Random";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const SSHD = "/usr/sbin/sshd";

/** Whether there is one on this computer. */
export const hasSshd =
  (await programHere(SSHD).pipe(Effect.provide(NodeServices.layer), Effect.runPromise)) !== undefined;

/** Runs a script to its end in a folder, and has what it printed. */
const sh = Effect.fnUntraced(function* (cwd: string, script: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const command = ChildProcess.make("bash", ["-c", script], { cwd, extendEnv: true });
  const { all, exitCode } = yield* spawner.spawn(command).pipe(ChildProcessUtils.collectAll, Effect.scoped);
  return exitCode === 0 ? all.trim() : yield* Effect.die(new Error(`It did not run: ${all}`));
});

/**
 * An OpenSSH server of a test's own on this computer, whose files are those of a folder `home`, and an agent with the key
 * that it lets in. Both end with the scope.
 */
export const sshdHere = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "loft-sshd-" }));
  // Below those that the system gives to outgoing connections.
  const port = yield* Random.nextIntBetween(20_000, 32_000);
  yield* sh(cwd, `mkdir home; for name in host login; do ssh-keygen -q -t ed25519 -N "" -C "" -f $name; done`);
  yield* fs.writeFileString(
    `${cwd}/sshd_config`,
    [
      `Port ${port}`,
      "ListenAddress 127.0.0.1",
      `HostKey ${cwd}/host`,
      `AuthorizedKeysFile ${cwd}/login.pub`,
      `PidFile ${cwd}/pid`,
      `Subsystem sftp internal-sftp -d ${cwd}/home`,
      "StrictModes no",
      "UsePAM no",
      "PermitRootLogin yes",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
    ].join("\n"),
  );
  yield* Effect.acquireRelease(sh(cwd, `${SSHD} -f ${cwd}/sshd_config -E ${cwd}/log`), () =>
    Effect.ignore(sh(cwd, "[ ! -e pid ] || kill $(cat pid)")),
  );
  yield* fs.exists(`${cwd}/pid`).pipe(waitUntil("the SSH server", (isThere) => isThere));
  const agent = yield* Effect.acquireRelease(
    sh(cwd, `eval "$(ssh-agent -a ${cwd}/agent)" > /dev/null; ssh-add -q login; echo $SSH_AGENT_PID`),
    (pid) => Effect.ignore(sh(cwd, `kill ${pid}`)),
  );
  const key = (yield* fs.readFileString(`${cwd}/host.pub`)).split(" ").slice(0, 2).join(" ").trim();
  return {
    port,
    user: yield* sh(cwd, "id -un"),
    home: `${cwd}/home`,
    /** That it shows, as a file of known hosts has it. */
    key,
    agent: { pid: Number(agent), socket: `${cwd}/agent`, publicKey: `${cwd}/login.pub` },
    /** Lets another key in, as whoever looks after the host does. */
    letIn: (publicKey: string) => fs.writeFileString(`${cwd}/login.pub`, `${publicKey}\n`, { flag: "a" }),
    /** Ends all connections that there are to it. New ones can be made. */
    breakOff: sh(cwd, "pkill -P $(cat pid) || true"),
  };
});
