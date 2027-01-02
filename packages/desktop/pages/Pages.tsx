import { useFork, useRuntime, useStart } from "@loft/plugin/host/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { useState } from "react";

import type { Server } from "../src/address.ts";
import { ChooseWhere, Connect, Forget, Look, PinServers, SetAskOnLaunch } from "../src/contract.ts";
import type { Shown } from "../src/contract.ts";
import { ConnectPage } from "./ConnectPage.tsx";
import { LocalPage, useShowLog } from "./LocalPage.tsx";
import { ProblemPage } from "./ProblemPage.tsx";
import { nameOf } from "./problems.ts";
import { ProfilePicker } from "./ProfilePicker.tsx";
import { askShell, hearShown } from "./shell.ts";
import type { ShellSilent } from "./shell.ts";
import { WherePage } from "./WherePage.tsx";

class NotRemoved extends Schema.TaggedError<NotRemoved>()("NotRemoved", { message: Schema.String }) {}

/** One after the other, so that the last answer is what there is now. */
const lookInTurn = Semaphore.makeUnsafe(1).withPermit(askShell(Look, null));

/** What the shell shows while there is no app: transitions seamlessly in the same window once a server opens. */
export function Pages({ first: asOpened }: { readonly first: Shown }) {
  const runtime = useRuntime();
  const start = useStart();
  const showLog = useShowLog();

  const [first, setFirst] = useState(asOpened);
  const [servers, setServers] = useState(first.servers);
  const [pinnedServers, setPinnedServers] = useState(first.pinnedServers);
  const [lastUsed, setLastUsed] = useState(first.lastUsed);
  const [askOnLaunch, setAskOnLaunch] = useState(first.askOnLaunch);
  const [offered, setOffered] = useState(first.offered);
  const [failed, setFailed] = useState(first.failed);
  const [asked, setAsked] = useState<Server>();
  const [isChoosing, setIsChoosing] = useState(first.failed === null || first.failed.isRemoval === true);
  const [isAddingServer, setIsAddingServer] = useState(false);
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
    // Selecting local when stopped or installing opens the smooth stepped LocalPage in the same window.
    if (server === first.local && first.localState !== "running") {
      setIsBringing(true);
      setFailed(null);
      return;
    }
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

  /** What there is now. Without any server, it is as at the first start. */
  const lookAgain = Effect.map(lookInTurn, (now) => {
    setFirst(now);
    setServers(now.servers);
    setPinnedServers(now.pinnedServers);
    setLastUsed(now.lastUsed);
    setAskOnLaunch(now.askOnLaunch);
    setWhere(now.onboarding?.chosen ?? null);
    if (now.servers.length === 0) {
      setOffered(now.offered);
      setIsAddingServer(false);
    }
  });
  useFork(
    () =>
      hearShown(() => {
        start(Effect.ignore(lookAgain));
      }),
    [lookAgain, start],
  );

  const forgotten = (server: Server) => Effect.andThen(askShell(Forget, server), lookAgain);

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

  const pinServers = (pinned: ReadonlyArray<Server>) => {
    setPinnedServers(pinned);
    run(Effect.asVoid(askShell(PinServers, pinned)), "Couldn't save your pinned servers. Try again.");
  };

  const updateAskOnLaunch = (ask: boolean) => {
    setAskOnLaunch(ask);
    run(Effect.asVoid(askShell(SetAskOnLaunch, ask)), "Couldn't save your startup choice. Try again.");
  };

  const choose = (chosen: "here" | "there" | null) => {
    run(
      Effect.map(askShell(ChooseWhere, chosen), () => {
        setWhere(chosen);
      }),
      "The app didn't save your choice. Try again.",
    );
  };

  const leave = {
    name: servers.length > 0 ? "Back" : "Open another server",
    onAct: () => {
      setIsBringing(false);
      setFailed(null);
      setIsChoosing(true);
    },
  };

  if (isBringing) {
    return <LocalPage initialState={first.localState} leave={leave} />;
  }
  if (first.onboarding !== null && where === "here") {
    return (
      <LocalPage
        initialState={first.localState}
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

  if (isChoosing || failed === null) {
    if (servers.length > 0 && offered === null && !isAddingServer) {
      return (
        <ProfilePicker
          servers={servers}
          pinnedServers={pinnedServers}
          lastUsed={lastUsed}
          askOnLaunch={askOnLaunch}
          local={first.local}
          hasLocal={first.hasLocal}
          localState={first.localState}
          localProblem={first.localProblem}
          asked={asked}
          failed={failed}
          trouble={trouble}
          onConnect={connect}
          onUseLocal={() => {
            setIsBringing(true);
            setFailed(null);
          }}
          onAddServer={() => {
            setFailed(null);
            setTrouble(undefined);
            setIsAddingServer(true);
          }}
          onForget={forget}
          onRemoveLocal={removeLocal}
          onPinChange={pinServers}
          onAskOnLaunchChange={updateAskOnLaunch}
        />
      );
    }

    return (
      <ConnectPage
        onBack={
          servers.length > 0
            ? () => {
                setFailed(null);
                setTrouble(undefined);
                setOffered(null);
                setIsAddingServer(false);
              }
            : first.onboarding === null
              ? undefined
              : () => {
                  choose(null);
                }
        }
        offered={offered}
        asked={asked}
        failed={failed}
        trouble={trouble}
        onWrite={() => {
          setFailed(null);
          setTrouble(undefined);
        }}
        onConnect={connect}
      />
    );
  }

  return (
    <ProblemPage
      {...failed}
      onTryAgain={() => {
        connect(failed.server);
      }}
      others={failed.problem.reason === "local" ? [showLog, leave] : [leave]}
    />
  );
}
