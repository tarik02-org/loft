import { expect, it } from "@effect/vitest";
import { waitForSome } from "@loft/domain/testing/waiting";
import { makeRuntime, RuntimeContext } from "@loft/plugin/host/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { LocalPage } from "../pages/LocalPage.tsx";
import { Pages } from "../pages/Pages.tsx";
import { ProblemPage } from "../pages/ProblemPage.tsx";
import { Shell } from "../pages/shell.ts";
import { Server } from "../src/address.ts";

const renderer = (layer: Layer.Layer<never>) =>
  Effect.gen(function* () {
    const runtime = makeRuntime(layer);
    yield* Effect.addFinalizer(() => runtime.disposeEffect);

    const place = document.createElement("div");
    const root = createRoot(place);
    yield* Effect.addFinalizer(() => Effect.sync(() => root.unmount()));
    const show = (page: ReactNode) =>
      flushSync(() => {
        root.render(<RuntimeContext value={runtime}>{page}</RuntimeContext>);
      });
    return { place, show };
  });

it.effect("retries by the window's clock only while a server can come back", () =>
  Effect.gen(function* () {
    const { show } = yield* renderer(Layer.succeed(Clock.Clock, yield* Clock.Clock));
    const tried: string[] = [];
    const problem = (reason: "unreachable" | "certificate", name: string) => (
      <ProblemPage
        server={name}
        problem={{ reason, detail: "" }}
        others={[]}
        onTryAgain={() => {
          tried.push(name);
        }}
      />
    );

    show(problem("unreachable", "first"));
    yield* TestClock.adjust("4 seconds");
    expect(tried).toEqual([]);
    show(problem("unreachable", "next"));
    yield* TestClock.adjust("1 second");
    expect(tried).toEqual(["next"]);

    show(problem("certificate", "next"));
    yield* TestClock.adjust("5 seconds");
    expect(tried).toEqual(["next"]);
  }),
);

it.effect("uses the window's shell for both local progress and button presses", () =>
  Effect.gen(function* () {
    const calls: string[] = [];
    let listening = false;
    const { place, show } = yield* renderer(
      Layer.succeed(Shell, {
        ask: (name) => {
          calls.push(name);
          return Promise.resolve(name === "local/open" ? { reason: "local", detail: "Could not start" } : null);
        },
        heedLocalStep: () => {
          listening = true;
          return () => {
            listening = false;
          };
        },
      }),
    );

    show(<LocalPage leave={{ name: "Back", onAct: () => undefined }} />);
    expect(listening).toBe(true);
    expect(calls).toEqual(["local/open"]);

    const log = yield* Effect.sync(() =>
      Array.from(place.querySelectorAll("button")).find((button) => button.textContent === "Show log"),
    ).pipe(waitForSome("Show log"));
    log.click();
    expect(calls).toEqual(["local/open", "local/log"]);

    show(null);
    expect(listening).toBe(false);
  }),
);

it.effect("shows only populated server groups before a drag", () =>
  Effect.gen(function* () {
    const { place, show } = yield* renderer(Layer.empty);
    const home = Server.make("https://home.example.com");
    const work = Server.make("https://work.example.com");
    const servers = [home, work];
    const groups = (pinnedServers: ReadonlyArray<Server>) => {
      show(
        <Pages
          key={pinnedServers.length}
          first={{
            servers,
            pinnedServers,
            lastUsed: [],
            askOnLaunch: true,
            failed: { server: home, problem: { reason: "local", detail: "Removal failed" }, isRemoval: true },
            offered: null,
            local: home,
            hasLocal: true,
            localState: "none",
            isBringing: false,
            onboarding: null,
          }}
        />,
      );
      return Array.from(place.querySelectorAll("h2"), (heading) => heading.textContent);
    };

    expect(groups([])).toEqual(["Recent"]);
    expect(place.textContent).toContain("Removal failed");
    expect(groups([home])).toEqual(["Pinned", "Recent"]);
    expect(groups(servers)).toEqual(["Pinned"]);
  }),
);
