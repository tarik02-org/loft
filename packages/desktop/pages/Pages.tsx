import { useRuntime, useStart } from "@loft/plugin/host/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useState } from "react";

import type { Server } from "../src/address.ts";
import { ChooseWhere, Connect, Forget, Look } from "../src/contract.ts";
import type { Shown } from "../src/contract.ts";
import { ConnectPage } from "./ConnectPage.tsx";
import { LocalPage, useShowLog } from "./LocalPage.tsx";
import { ProblemPage } from "./ProblemPage.tsx";
import { nameOf } from "./problems.ts";
import { askShell } from "./shell.ts";
import type { ShellSilent } from "./shell.ts";
import { WherePage } from "./WherePage.tsx";

class NotRemoved extends Schema.TaggedError<NotRemoved>()("NotRemoved", { message: Schema.String }) {}

/** What the shell shows while there is no app: once a server is open, it closes this window. */
export function Pages({ first: asOpened }: { readonly first: Shown }) {
  const runtime = useRuntime();
  const start = useStart();
  const showLog = useShowLog();

  const [first, setFirst] = useState(asOpened);
  const [servers, setServers] = useState(first.servers);
  const [failed, setFailed] = useState(first.failed);
  const [asked, setAsked] = useState<Server>();
  const [isChoosing, setIsChoosing] = useState(first.failed === null);
  /** What was asked of the shell and did not work. */
  const [trouble, setTrouble] = useState<string>();
  /** What was chosen in the step on where Loft runs. */
  const [where, setWhere] = useState(first.onboarding?.chosen ?? null);
  const [isBringing, setIsBringing] = useState(first.isBringing);

  const run = (asking: Effect.Effect<void, ShellSilent>, says: string) => {
    setTrouble(undefined);
    asking.pipe(
      Effect.catchTag("ShellSilent", () =>
        Effect.sync(() => {
          setTrouble(says);
          setIsChoosing(true);
        }),
      ),
      start,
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
  /** What there is without that server. Without any, it is as at the first start. */
  const forgotten = (server: Server) =>
    askShell(Forget, server).pipe(
      Effect.andThen(askShell(Look, null)),
      Effect.map((now) => {
        setFirst(now);
        setServers(now.servers);
        setWhere(now.onboarding?.chosen ?? null);
      }),
    );
  const forget = (server: Server) => {
    run(forgotten(server), `Couldn't remove ${nameOf(server)}, and you may still be signed in there. Try again.`);
  };

  const removeLocal = () =>
    first.local === null
      ? Promise.resolve()
      : forgotten(first.local).pipe(
          Effect.catchTag("ShellSilent", () =>
            Effect.fail(new NotRemoved({ message: "Couldn't remove Loft from this computer. Try again." })),
          ),
          runtime.runPromise,
        );
  const choose = (chosen: "here" | "there" | null) => {
    run(
      Effect.map(askShell(ChooseWhere, chosen), () => {
        setWhere(chosen);
      }),
      "The app didn't save your choice. Try again.",
    );
  };
  const leave = {
    name: "Open another server",
    onAct: () => {
      setIsBringing(false);
      setFailed(null);
      setIsChoosing(true);
    },
  };

  if (isBringing) {
    return <LocalPage leave={leave} />;
  }
  if (first.onboarding !== null && where === "here") {
    return (
      <LocalPage
        leave={{
          name: "Back",
          onAct: () => {
            choose(null);
          },
        }}
      />
    );
  }
  if (first.onboarding !== null && where === null) {
    return (
      <WherePage
        trouble={trouble}
        onHere={() => {
          choose("here");
        }}
        onThere={() => {
          choose("there");
        }}
      />
    );
  }
  return isChoosing || failed === null ? (
    <ConnectPage
      local={first.local}
      onBack={
        first.onboarding === null
          ? undefined
          : () => {
              choose(null);
            }
      }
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
      onRemoveLocal={removeLocal}
    />
  ) : (
    <ProblemPage
      {...failed}
      onTryAgain={() => {
        connect(failed.server);
      }}
      others={failed.problem.reason === "local" ? [showLog, leave] : [leave]}
    />
  );
}
