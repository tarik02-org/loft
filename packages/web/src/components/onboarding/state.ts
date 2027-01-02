import { addedTo } from "@loft/plugin/host/contributed";
import { EnvironmentServers } from "@loft/plugin/web/EnvironmentServers";
import { useAuthStatus } from "@loft/client/auth/entering";
import { useHarnesses, useModels, useOlder, useProviders, useThreads } from "@loft/client/queries/lists";
import { partId } from "@loft/domain/SettingsPart";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import * as Schema from "effect/Schema";
import { createContext } from "react";
import type { ReactNode } from "react";

import { pluginServices } from "#/components/connections/service.ts";
import { partKey } from "#/components/frame/page.ts";
import { HARNESS_IDS, isPluginEnabled } from "#/components/onboarding/pluginsCatalog.ts";
import { hasPasskeys } from "#/connection/passkeys.ts";
import { useArePluginsHere, usePlugins } from "#/plugins/plugins.ts";

export const PASSKEYS_ROW = partId("passkeys");

export const Progress = Schema.Literals([
  "new",
  "plugins",
  "models",
  "environments",
  "coding",
  "chats",
  "security",
  "composer",
  "done",
]);
export type Progress = typeof Progress.Type;
export const ComposerTour = createContext<{ readonly phone: ReactNode; readonly finish: () => void } | undefined>(
  undefined,
);
export const SettingsTour = createContext<ReactNode>(null);
export const Resume = createContext<
  { readonly label: string; readonly start: () => void; readonly dismiss: () => void } | undefined
>(undefined);

export interface TourStep {
  readonly id: Exclude<Progress, "new" | "plugins" | "done">;
  readonly label: string;
  readonly title: string;
  readonly body: string;
  readonly selector: string;
  readonly optional?: true;
}

export const useIsLocalLoft = () => useAuthStatus().data?.isOwnComputer === true;

export function useIsFreshLoft(): boolean {
  const models = useModels();
  const providers = useProviders();
  const harnesses = useHarnesses();
  const threads = useThreads();
  const older = useOlder();
  const { infos } = usePlugins();
  const arePluginsHere = useArePluginsHere();
  return (
    arePluginsHere &&
    infos !== undefined &&
    infos.length > 0 &&
    models.length === 0 &&
    providers.length === 0 &&
    harnesses.length === 0 &&
    threads.length === 0 &&
    older.length === 0
  );
}

export function useOnboardingSteps(): ReadonlyArray<TourStep> {
  const isLocal = useIsLocalLoft();
  const { contributed, infos = [] } = usePlugins();
  const hasHarness = infos.some((one) => HARNESS_IDS.has(one.id) && isPluginEnabled(one));
  const steps: TourStep[] = [
    {
      id: "models",
      label: "Models",
      title: "Add a model in Settings → Models",
      body: hasHarness
        ? "Choose Add to enter a provider’s API key or sign in to a harness with your account."
        : "Choose Add to enter an API key from a provider such as Anthropic or OpenAI. Then choose the models to use.",
      selector: `[data-page="models"] [data-setting="${partKey(PROVIDERS)}"]`,
    },
    {
      id: "environments",
      label: "Environments",
      title: isLocal ? "Work on this computer" : "Give agents somewhere to work",
      body: isLocal
        ? "This computer is already connected. Choose a folder under your first message. Agents run as you, with access to your files."
        : addedTo(contributed, EnvironmentServers).length > 0
          ? "Add a computer with Loft Link, a server over SSH or a sandbox template. You can also start in the server workspace."
          : "Add a computer with Loft Link or a server over SSH. You can also start in the server workspace.",
      selector: '[data-onboarding-target="environments"]',
    },
  ];

  const services = pluginServices(contributed);
  const hasForge = infos.some((one) => ["github", "gitlab", "atlassian"].includes(one.id) && isPluginEnabled(one));
  if (hasForge && services.some((service) => service.for === "coding")) {
    steps.push({
      id: "coding",
      label: "Coding",
      title: "Connect your coding accounts",
      body: "Connect an account so agents can work with your repositories or issues.",
      selector: '[data-anchor="connections"] [data-part-body] > section',
      optional: true,
    });
  }
  if (services.some((service) => service.for === "chats")) {
    steps.push({
      id: "chats",
      label: "Chats",
      title: "Connect your chats",
      body: "Connect a chat to talk to agents away from Loft. Choose who they may answer.",
      selector: '[data-anchor="connections"] [data-part-body] > section',
      optional: true,
    });
  }
  if (!isLocal && hasPasskeys) {
    steps.push({
      id: "security",
      label: "Passkey",
      title: "Add a passkey in Settings → Sign-in",
      body: "Use your fingerprint, face or security key instead of typing your password next time.",
      selector: `[data-page="security"] [data-setting="${PASSKEYS_ROW}"]`,
      optional: true,
    });
  }
  steps.push({
    id: "composer",
    label: "First thread",
    title: "Start your first thread",
    body: "Write what you want done. Choose a model, a folder and a permission level under your message, then send it.",
    selector: '[data-onboarding-target="composer"]',
  });
  return steps;
}
