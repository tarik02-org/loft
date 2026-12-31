import * as Effect from "effect/Effect";
import { useState } from "react";

import type { Server } from "../src/address.ts";
import { Connect, Forget } from "../src/contract.ts";
import type { Shown } from "../src/contract.ts";
import { ConnectPage } from "./ConnectPage.tsx";
import { ProblemPage } from "./ProblemPage.tsx";
import { nameOf } from "./problems.ts";
import { askShell } from "./shell.ts";
import type { ShellSilent } from "./shell.ts";

/** What the shell shows while there is no app: once a server is open, it closes this window. */
export function Pages({ first }: { readonly first: Shown }) {
  const [servers, setServers] = useState(first.servers);
  const [failed, setFailed] = useState(first.failed);
  const [asked, setAsked] = useState<Server>();
  const [isChoosing, setIsChoosing] = useState(first.failed === null);
  /** What was asked of the shell and did not work. */
  const [trouble, setTrouble] = useState<string>();

  const run = (asking: Effect.Effect<void, ShellSilent>, says: string) => {
    setTrouble(undefined);
    asking.pipe(
      Effect.catchTag("ShellSilent", () =>
        Effect.sync(() => {
          setTrouble(says);
          setIsChoosing(true);
        }),
      ),
      Effect.runFork,
    );
  };

  const connect = (server: Server, isOpenWell = false) => {
    // One that does not answer is waited for longer than the page waits to ask again.
    if (asked !== undefined) {
      return;
    }
    setAsked(server);
    run(
      askShell(Connect, { server, isOpenWell }).pipe(
        Effect.map((problem) => {
          setFailed(problem === null ? null : { server, problem });
        }),
        Effect.ensuring(
          Effect.sync(() => {
            setAsked(undefined);
          }),
        ),
      ),
      `Couldn't open ${nameOf(server)}. Try again.`,
    );
  };
  const forget = (server: Server) => {
    run(
      Effect.map(askShell(Forget, server), () => {
        setServers((before) => before.filter((other) => other !== server));
      }),
      `Couldn't remove ${nameOf(server)}, and you may still be signed in there. Try again.`,
    );
  };

  return isChoosing || failed === null ? (
    <ConnectPage
      offered={first.offered}
      servers={servers}
      asked={asked}
      failed={failed}
      trouble={trouble}
      onWrite={() => {
        setFailed(null);
        setTrouble(undefined);
      }}
      onConnect={connect}
      onForget={forget}
    />
  ) : (
    <ProblemPage
      {...failed}
      onTryAgain={() => {
        connect(failed.server);
      }}
      onLeave={() => {
        setFailed(null);
        setIsChoosing(true);
      }}
    />
  );
}
