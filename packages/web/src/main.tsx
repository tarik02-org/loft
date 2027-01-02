import { queryClient } from "@loft/client/connection/client";
import { followNetwork } from "@loft/client/connection/connection";
import { runIn } from "@loft/client/connection/place";
import { followSight } from "@loft/client/connection/sight";
import { effectLogger, log } from "@loft/client/telemetry/log";
import { makeRuntime, RuntimeContext } from "@loft/plugin/host/runtime";
import { Boundary } from "@loft/ui/Boundary";
import { PartMissing } from "@loft/ui/missingPart";
import { Tips } from "@loft/ui/Tip";
import { Waiting } from "@loft/ui/Waiting";
import { drawScrollBars } from "@loft/ui/scrollBars";
import { followKeyboard } from "@loft/ui/screenKeyboard";
import { followTitleBar } from "@loft/ui/titleBar";
import { QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import { StrictMode, useEffect } from "react";
import type { ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { createStore, useStore } from "zustand";

import { AppTrouble } from "#/components/frame/AppTrouble.tsx";
import { SignInGate } from "#/components/frame/SignIn.tsx";
import { makePage } from "#/connection/page.ts";
import { followUpgrades, tellOfMissing } from "#/connection/upgrade.ts";
import { holdZoom } from "#/host/zoom.ts";
import { bringApp } from "#/start/bringApp.ts";
import { isKnownHere } from "#/start/plan.ts";
import "#/styles/styles.css";

// What a page begins with: the way in, and what the app needs from its first moment on. Whatever is imported here comes
// also to who is not signed in, so the rest is in `app.tsx`.

runIn(makePage());
const runtime = makeRuntime(
  Layer.mergeAll(
    Layer.succeed(Logger.CurrentLoggers, new Set([effectLogger])),
    Layer.effectDiscard(followNetwork),
    Layer.effectDiscard(Effect.forkScoped(followSight)),
  ),
);

const app = createStore<{ readonly isAsked?: true; readonly App?: ComponentType; readonly error?: PartMissing }>(
  () => ({}),
);
const loadApp = Effect.tryPromise({
  try: () => {
    bringApp();
    // Handed on whole, the module would lack what it exports: the bundler gives it a name that its file does not have.
    return import("#/app.tsx").then(({ openApp }) => ({ openApp }));
  },
  catch: (cause) => new PartMissing({ cause }),
}).pipe(
  Effect.flatMap(({ openApp }) => openApp),
  Effect.match({
    onSuccess: (App) => {
      app.setState({ App });
    },
    onFailure: (error) => {
      app.setState({ error });
    },
  }),
  // What it has begun goes on for as long as the page is there.
  Effect.andThen(Effect.never),
  Effect.scoped,
);
const bringOnce = () => {
  if (app.getState().isAsked === undefined) {
    app.setState({ isAsked: true });
    runtime.runFork(loadApp);
  }
};

/** Waits for it without a `Suspense`, after which React would hold back the app for a moment. */
function AppInside() {
  const { App, error } = useStore(app);
  useEffect(bringOnce, []);
  if (error !== undefined) {
    throw error;
  }
  return App === undefined ? <Waiting isPage /> : <App />;
}

// Without the app's style sheet nothing begins: `page/firstFiles.ts` loads the page again, or lies over it and says so.
const isStyled = getComputedStyle(document.documentElement).getPropertyValue("--fold-duration") !== "";
const container = isStyled ? document.querySelector("#root") : null;
if (container !== null) {
  if (isKnownHere()) {
    bringOnce();
  }
  tellOfMissing();
  runtime.runFork(followUpgrades);
  if (window.loftShell !== undefined) {
    document.documentElement.setAttribute("data-shell", "");
  }
  followTitleBar();
  followKeyboard();
  holdZoom();
  drawScrollBars();
  createRoot(container, {
    onCaughtError: (error, { errorBoundary }) => {
      const plugin = errorBoundary instanceof Boundary ? errorBoundary.props.plugin : undefined;
      log.error("A part of the page broke", { error, plugin });
    },
  }).render(
    <StrictMode>
      <RuntimeContext value={runtime}>
        <Boundary instead={({ error }) => <AppTrouble error={error} />}>
          <QueryClientProvider client={queryClient}>
            <Tips>
              <SignInGate>
                <AppInside />
              </SignInGate>
            </Tips>
          </QueryClientProvider>
        </Boundary>
      </RuntimeContext>
    </StrictMode>,
  );
}
