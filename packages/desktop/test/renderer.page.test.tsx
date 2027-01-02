import { expect, it } from "@effect/vitest";
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { makeRuntime, RuntimeContext } from "@loft/plugin/host/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Json } from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { LocalPage } from "../pages/LocalPage.tsx";
import { Pages } from "../pages/Pages.tsx";
import { ProblemPage } from "../pages/ProblemPage.tsx";
import { Shell } from "../pages/shell.ts";
import { Server } from "../src/address.ts";
import type { Shown } from "../src/contract.ts";

const renderer = (layer: Layer.Layer<never>) =>
  Effect.gen(function* () {
    const runtime = makeRuntime(layer);
    yield* Effect.addFinalizer(() => runtime.disposeEffect);

    const place = document.createElement("div");
    document.body.append(place);
    const root = createRoot(place);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        root.unmount();
        place.remove();
      }),
    );
    const queryClient = new QueryClient();
    const show = (page: ReactNode) =>
      flushSync(() => {
        root.render(
          <RuntimeContext value={runtime}>
            <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>
          </RuntimeContext>,
        );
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
        heedShown: () => () => undefined,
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
    const { place, show } = yield* renderer(
      Layer.succeed(Shell, {
        ask: () => Promise.resolve(null),
        heedShown: () => () => undefined,
        heedLocalStep: () => () => undefined,
      }),
    );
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
            localProblem: null,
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

const HERE = Server.make("http://localhost:4400");
const pressed = (role: string, name: string) =>
  Effect.sync(() =>
    Array.from(document.querySelectorAll<HTMLElement>(role)).find(
      (one) => one.textContent === name || one.getAttribute("aria-label") === name,
    ),
  ).pipe(
    waitForSome(name),
    Effect.tap((one) => Effect.sync(() => one.click())),
  );
const reads = (words: string) =>
  Effect.sync(() => document.body.textContent).pipe(waitUntil(words, (text) => text.includes(words)));

it.live("shows what becomes of the server on this computer, and asks before its agents stop or its data goes", () =>
  Effect.gen(function* () {
    const shown: Shown = {
      servers: [HERE],
      pinnedServers: [],
      lastUsed: [],
      askOnLaunch: true,
      failed: null,
      offered: null,
      local: HERE,
      hasLocal: true,
      localState: "running",
      localProblem: null,
      isBringing: false,
      onboarding: null,
    };
    let now = shown;
    let heed: (() => void) | undefined;
    const asked: string[] = [];
    const answers: Record<string, () => Json> = {
      look: () => now,
      "local/look": () => ({ data: "/home/kim/loft/data", agents: 2 }),
      "local/delete": () => "What is left is in /home/kim/loft/deleting",
    };
    const { place, show } = yield* renderer(
      Layer.succeed(Shell, {
        ask: (name, input) => {
          asked.push(`${name} ${JSON.stringify(input)}`);
          return Promise.resolve(answers[name]?.() ?? null);
        },
        heedShown: (hear) => {
          heed = hear;
          return () => undefined;
        },
        heedLocalStep: () => () => undefined,
      }),
    );
    const becomes = (next: Partial<Shown>) => {
      now = { ...now, ...next };
      heed?.();
    };
    show(<Pages first={shown} />);

    yield* pressed("button", "Manage Loft on this computer");
    yield* pressed("[role=menuitem]", "Stop");
    yield* reads("2 agents are working. They will continue when you start Loft again.");
    expect(asked).not.toContain('local/run "stop"');
    yield* pressed("[role=dialog] button", "Stop");
    yield* Effect.succeed(asked).pipe(waitUntil("the stop", (all) => all.includes('local/run "stop"')));

    becomes({ localState: "stopping" });
    yield* reads("Stopping…");
    expect(place.querySelector("[aria-label='Manage Loft on this computer']")?.hasAttribute("disabled")).toBe(true);
    becomes({ localState: "failing", localProblem: "Loft is still finishing its work\nmore" });
    yield* reads("Loft is still finishing its work");
    becomes({ localState: "stopped", localProblem: null });
    yield* reads("Stopped");

    yield* pressed("button", "Manage Loft on this computer");
    yield* pressed("[role=menuitem]", "Delete data…");
    yield* reads("/home/kim/loft/data");
    yield* reads("2 agents are working. They will be stopped.");
    yield* pressed("[role=dialog] button", "Delete data");
    yield* reads("What is left is in /home/kim/loft/deleting");
  }),
);
