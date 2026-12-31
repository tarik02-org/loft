import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import cluster from "node:cluster";

import type { StartServer } from "../launcher/launching.ts";
import { Stop } from "../site/launching.ts";
import * as NodeOutput from "./NodeOutput.ts";

/** In characters, of what a server has printed. */
const LOG_KEPT = 8000;
/** For what it has printed at last. A program that it has started may hold its output open for longer. */
const LAST_WORDS = "1 second";

/**
 * Starts a file with Node.js, as a process that listens at the ports of this one. So another one can take such a port
 * over, and nobody finds it closed meanwhile.
 */
export const start: StartServer = (file, env, { hear, end }) => {
  // Each takes its connections from the system itself, which is what Node.js would else do here for all of them.
  cluster.schedulingPolicy = cluster.SCHED_NONE;
  cluster.setupPrimary({ exec: file, args: [], silent: true });
  const worker = cluster.fork(env);
  const { process: server } = worker;
  let log = "";
  for (const [from, to] of [
    [server.stdout, "stdout"],
    [server.stderr, "stderr"],
  ] as const) {
    from?.setEncoding("utf8").on("data", (text: string) => {
      NodeOutput.write(text, to);
      log = (log + text).slice(-LOG_KEPT);
    });
  }
  server.on("message", hear);
  /** Those that it was told to stop with. */
  const told = new Set<string>();
  server.once("exit", (code, signal) => {
    // No code if a signal has ended it. Node.js hears of none while it exits, so one that is passed on just then does
    // that to a server which is done.
    end(code ?? (signal !== null && told.has(signal) ? 0 : 1));
  });
  // Without anybody who hears of it, this process would end, and all servers with it.
  worker.on("error", ({ message }: Error) => {
    // Else it has only not heard what it was told, as it was gone already.
    if (server.pid === undefined) {
      log += message;
      end(1);
    }
  });
  const closed = Deferred.makeUnsafe<void>();
  server.once("close", () => {
    Deferred.doneUnsafe(closed, Effect.void);
  });
  return {
    tell: (message) => void server.send(message),
    kill: (signal) => {
      if (signal === "SIGKILL") {
        server.kill(signal);
        return;
      }
      told.add(signal);
      if (process.platform === "win32") {
        server.send(Stop.make({ signal }));
      } else {
        server.kill(signal);
      }
    },
    log: Effect.map(Effect.timeoutOption(Deferred.await(closed), LAST_WORDS), () => log),
  };
};
