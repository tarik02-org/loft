import { makeRuntime, RuntimeContext } from "@loft/plugin/host/runtime";
import { DARK } from "@loft/ui/wornMarks";
import { Tips } from "@loft/ui/Tip";
import { followTitleBar } from "@loft/ui/titleBar";
import { Trouble } from "@loft/ui/Trouble";
import { unheard } from "@loft/utils/answering";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { StrictMode } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { Look, LookAtComputer, LookAtLicenses } from "../src/contract.ts";
import { COMPUTER_PART, LICENSES_PART } from "../src/pages.ts";
import { ComputerPage } from "./ComputerPage.tsx";
import { LicensesPage } from "./LicensesPage.tsx";
import { Pages } from "./Pages.tsx";
import { askShell } from "./shell.ts";
import "./styles.css";

/** The system's, or what the app had on last: the shell asks for that mode as if the system did. */
const darkWanted = window.matchMedia("(prefers-color-scheme: dark)");
const wear = () => {
  document.documentElement.toggleAttribute(DARK, darkWanted.matches);
};
wear();
darkWanted.addEventListener("change", wear);
followTitleBar();

const reload = () => {
  window.location.reload();
};

/** For the dialogs, which keep in it how far they are. */
const queryClient = new QueryClient();

const container = document.querySelector("#root");
if (container !== null) {
  const runtime = makeRuntime(Layer.empty);
  const root = createRoot(container);
  window.addEventListener("pagehide", ({ persisted }) => {
    if (!persisted) {
      root.unmount();
      unheard(runtime.dispose());
    }
  });

  const show = (page: ReactNode) => {
    root.render(
      <StrictMode>
        <RuntimeContext value={runtime}>
          <QueryClientProvider client={queryClient}>
            <Tips>{page}</Tips>
          </QueryClientProvider>
        </RuntimeContext>
      </StrictMode>,
    );
  };
  // Three windows of the shell have this page. Each is answered only what is its own, whatever its address says.
  const drawn =
    window.location.hash === COMPUTER_PART
      ? Effect.map(askShell(LookAtComputer, null), (first) => show(<ComputerPage first={first} />))
      : window.location.hash === LICENSES_PART
        ? Effect.map(askShell(LookAtLicenses, null), (all) => show(<LicensesPage all={all} />))
        : Effect.map(askShell(Look, null), (first) => show(<Pages first={first} />));
  drawn.pipe(
    Effect.catchTag("ShellSilent", () =>
      Effect.sync(() => {
        root.render(<Trouble kind="broken" isPage actions={[{ name: "Try again", onAct: reload }]} />);
      }),
    ),
    runtime.runFork,
  );
}
