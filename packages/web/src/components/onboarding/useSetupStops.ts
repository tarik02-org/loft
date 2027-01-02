import { addedTo } from "@loft/plugin/host/contributed";
import { EnvironmentServers } from "@loft/plugin/web/EnvironmentServers";
import { useNavigate } from "@tanstack/react-router";
import * as Effect from "effect/Effect";

import { pluginServices } from "#/components/connections/service.ts";
import { toSettings, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { FORGES, HARNESSES, isOn } from "#/components/onboarding/pluginsCatalog.ts";
import type { SetupStop } from "#/components/onboarding/progress.ts";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { until } from "#/components/onboarding/tour.ts";
import type { Stop } from "#/components/onboarding/tour.ts";
import { useIsLocalLoft } from "#/components/onboarding/useIsLocalLoft.ts";
import { hasPasskeys } from "#/connection/passkeys.ts";
import { usePlugins } from "#/plugins/plugins.ts";

const isInThread = () => window.location.pathname.startsWith("/threads/");

/** What is to be set up in a new Loft, by where it runs and by the plugins that are on. */
export function useSetupStops(): ReadonlyArray<Stop<SetupStop>> {
  const isLocal = useIsLocalLoft();
  const { contributed, infos = [] } = usePlugins();
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const openPage = (to: "/" | "/environments") =>
    Effect.sync(() => {
      void navigate({ to, search: (search) => ({ ...search, ...toSettings(undefined) }) });
    });
  const openSection = (section: Parameters<typeof openSettings>[0]) =>
    Effect.sync(() => {
      openSettings(section);
    });

  const isAnyOn = (ids: ReadonlySet<string>) => infos.some((one) => ids.has(one.id) && isOn(one));
  const services = pluginServices(contributed);
  const hasForge = isAnyOn(FORGES) && services.some((service) => service.for === "coding");
  const hasChats = services.some((service) => service.for === "chats");
  const hasSandboxes = addedTo(contributed, EnvironmentServers).length > 0;

  return [
    {
      id: "models",
      title: "Add a model in Settings → Models",
      body: isAnyOn(HARNESSES)
        ? "Choose Add to enter a provider’s API key or sign in to a harness with your account."
        : "Choose Add to enter an API key from a provider such as Anthropic or OpenAI. Then choose the models to use.",
      go: openSection("models"),
      opensPage: true,
      spot: SPOTS.providers,
      isInSettings: true,
    },
    {
      id: "environments",
      title: isLocal ? "Work on this computer" : "Give agents somewhere to work",
      body: isLocal
        ? "This computer is already connected. Choose a folder under your first message. Agents run as you, with access to your files."
        : `Add a computer with Loft Link${hasSandboxes ? ", a server over SSH or a sandbox template" : " or a server over SSH"}. You can also start in the server workspace.`,
      go: openPage("/environments"),
      opensPage: true,
      spot: SPOTS.environments,
    },
    ...(hasForge
      ? [
          {
            id: "coding" as const,
            title: "Connect your coding accounts",
            body: "Connect an account so agents can work with your repositories or issues.",
            isOptional: true,
            go: openSection("coding"),
            opensPage: true,
            spot: SPOTS.connections,
          },
        ]
      : []),
    ...(hasChats
      ? [
          {
            id: "chats" as const,
            title: "Connect your chats",
            body: "Connect a chat to talk to agents away from Loft. Choose who they may answer.",
            isOptional: true,
            go: openSection("chats"),
            opensPage: true,
            spot: SPOTS.connections,
          },
        ]
      : []),
    ...(!isLocal && hasPasskeys
      ? [
          {
            id: "security" as const,
            title: "Add a passkey in Settings → Sign-in",
            body: "Use your fingerprint, face or security key instead of typing your password next time.",
            isOptional: true,
            go: openSection("security"),
            opensPage: true,
            spot: SPOTS.passkeys,
            isInSettings: true,
          },
        ]
      : []),
    {
      id: "composer",
      title: "Start your first thread",
      body: "Write what you want done. Choose a model, a folder and a permission level under your message, then send it.",
      go: openPage("/"),
      opensPage: true,
      spot: SPOTS.composer,
      side: "top",
      leavesFocus: true,
      done: until(isInThread),
    },
  ];
}
