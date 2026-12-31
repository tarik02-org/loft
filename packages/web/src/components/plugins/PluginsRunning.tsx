import type { CredentialRef } from "@loft/domain/Credential";
import type { Zones } from "@loft/domain/Zones";
import { useFork } from "@loft/plugin/client/effects";
import { EnvironmentNotice } from "#/components/environments/TrustOffer.tsx";
import { About } from "#/components/plugins/About.tsx";
import { zoneForNewNow } from "@loft/client/finding/shownZone";
import { showReference } from "@loft/client/thread/showReference";
import type { DrawnByApp } from "@loft/plugin/host/appParts";
import { LoftProvider } from "@loft/plugin/host/LoftProvider";
import { Services } from "@loft/plugin/host/services";
import { GoTo } from "@loft/plugin/client/GoTo";
import { Message } from "@loft/plugin/client/Message";
import { DialogPresence, dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import { useNavigate, useSearch } from "@tanstack/react-router";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";

import type { About as MessageAbout } from "@loft/client/drafts/beginAbout";
import { beginAbout } from "@loft/client/drafts/beginAbout";
import { useCredentials } from "@loft/client/queries/lists";
import { knownNow } from "@loft/client/queries/together";
import { useDraftStore } from "@loft/plugin/client/drafts";
import { useGivenToPlugins } from "@loft/client/queries/givenToPlugins";
import { offerOf } from "@loft/client/commands/offers";
import { isPhoneNow } from "@loft/ui/useIsPhone";
import { pageOf } from "#/components/plugins/tabPages.ts";
import { composers } from "@loft/client/message/composers";
import { EquipmentLevel } from "#/components/equipment/EquipmentLevel.tsx";
import { PublicKeyText } from "#/components/settings/CredentialDialog.tsx";
import { CredentialUse, CredentialUsers } from "#/components/settings/keychain/CredentialUse.tsx";
import { renderLink } from "#/components/links/links.tsx";
import { useProperties } from "#/appearance/appearance.ts";
import { runPlugins } from "#/plugins/plugins.ts";
import { LoginCommand } from "#/components/environments/LoginCommand.tsx";
import { intoMessageBy } from "#/components/dock/InDock.tsx";
import { usePlaces } from "#/components/plugins/usePlaces.tsx";
import { NewEnvironmentOf } from "#/components/environments/NewEnvironmentOf.tsx";
import { PermissionsOf } from "#/components/permissions/PermissionsOf.tsx";
import { renderPluginMention } from "#/components/plugins/PluginMention.tsx";
import { renderCitation } from "#/components/cite/Citation.tsx";
import { renderLineField } from "#/components/composer/LineField.tsx";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { CitationContext, PluginMentionContext } from "@loft/ui/MentionChip";
import { LineFieldContext } from "@loft/ui/commentField";
import { LinkContext } from "@loft/ui/TextLink";

// The terminal is large, and most visits open none.
const TerminalScreen = later(() => import("#/components/dock/TerminalView.tsx").then((part) => part.TerminalView));

// Plugins draw these in settings and dialogs, with an editor and the choice of a model in them.
const ModelOptionRow = later(() =>
  import("#/components/plugins/ModelOptionRow.tsx").then((part) => part.ModelOptionRow),
);
const TextOptionRow = later(() => import("#/components/plugins/TextOptionRow.tsx").then((part) => part.TextOptionRow));
const PathField = later(() => import("#/components/folders/PathField.tsx").then((part) => part.PathField));
const SendToThread = dialogLater(() =>
  import("#/components/plugins/SendToThread.tsx").then((part) => part.SendToThread),
);
const ThreadField = later(() => import("#/components/plugins/ThreadField.tsx").then((part) => part.ThreadField));
const MayAskFor = later(() => import("#/components/permissions/MayAskFor.tsx").then((part) => part.MayAskFor));
const loadWork = () => import("#/components/plugins/WorkFields.tsx");
const MessageField = later(() => loadWork().then((part) => part.MessageField));
const ProjectField = later(() => loadWork().then((part) => part.ProjectField));
const WorkFields = later(() => loadWork().then((part) => part.WorkFields));

const PARTS: DrawnByApp = {
  About,
  EnvironmentNotice,
  Level: EquipmentLevel,
  LoginCommand,
  MayAskFor,
  MessageField,
  ModelOptionRow,
  NewEnvironmentOf,
  PathField,
  PermissionsOf,
  ProjectField,
  TerminalScreen,
  TextOptionRow,
  ThreadField,
  WorkFields,
};

function useGoing(choose: (about: MessageAbout) => void): GoTo["Service"] {
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const drafts = useDraftStore();
  const credentials = useCredentials();
  const zonesOf = (needs?: CredentialRef | Zones) =>
    typeof needs === "string" ? credentials.find(({ ref }) => ref === needs)?.zones : needs;

  return {
    sendToThread: (mention, needs) => Effect.sync(() => choose({ mention, zones: zonesOf(needs) })),
    newThread: (mention, needs) =>
      Effect.sync(() => {
        const draft = beginAbout(drafts, { mention, zones: zonesOf(needs) }, knownNow(), zoneForNewNow());
        void navigate({ to: "/", search: { settings: undefined, draft } });
      }),
    thread: (threadId) =>
      Effect.sync(() => {
        void navigate({ to: "/threads/$threadId", params: { threadId } });
      }),
    project: (projectId, row) =>
      Effect.sync(() => {
        void navigate({
          to: "/projects/$projectId/about",
          params: { projectId },
          search: { settings: undefined, row },
        });
      }),
    reference: (place) =>
      showReference(place, (threadId) => {
        void navigate({ to: "/threads/$threadId", params: { threadId }, search: { settings: undefined } });
      }),
    page: (address) =>
      Effect.sync(() => {
        const page = pageOf(address);
        // These may be open over what was there before.
        void navigate({ ...page, search: { ...page.search, settings: undefined } });
      }),
    settings: (page) =>
      Effect.sync(() => {
        openSettings(page);
      }),
  };
}

/** Where no project is open, what somebody has no message for goes into a new thread. */
function useMessageAnywhere(): Message["Service"] {
  const navigate = useNavigate();
  const toNew = () => {
    void navigate({ to: "/", search: {} });
  };
  return {
    ...intoMessageBy(toNew),
    quote: (text) =>
      Effect.sync(() => {
        if (!isPhoneNow()) {
          composers.current()?.insertQuote(text);
          return;
        }
        composers.handOver((composer) => {
          composer.insertQuote(text);
        }, toNew);
        // It is behind what somebody reads there, and they would not see that it has come.
        offerOf("composer.focus", false)?.run();
      }),
  };
}

/** Runs plugins while the app is open, and gives them what they work with. */
export function PluginsRunning({ children }: { readonly children: ReactNode }) {
  useFork(() => runPlugins, []);
  const [about, choose] = useState<MessageAbout>();
  const goTo = useGoing(choose);
  const message = useMessageAnywhere();
  const services = useMemo(() => Context.make(GoTo, goTo).pipe(Context.add(Message, message)), [goTo, message]);
  return (
    <Services add={services}>
      <GivenToPlugins>
        {children}
        <DialogPresence>
          {about === undefined ? undefined : <SendToThread {...about} onClose={() => choose(undefined)} />}
        </DialogPresence>
      </GivenToPlugins>
    </Services>
  );
}

function GivenToPlugins({ children }: { readonly children: ReactNode }) {
  const { kit, known } = useGivenToPlugins();
  const properties = useProperties();
  const { signedIn: end, connection } = useSearch({ from: "__root__" });
  const places = usePlaces();
  const signedIn = end === undefined ? null : { end, connection };
  return (
    <LoftProvider
      parts={PARTS}
      placeEntries={places.entriesOf}
      zoneForNew={zoneForNewNow}
      credentials={{ ...kit, PublicKey: PublicKeyText, CredentialUse, CredentialUsers }}
      signedIn={signedIn}
      properties={properties}
      {...known}
    >
      <PluginMentionContext value={renderPluginMention}>
        <LinkContext value={renderLink}>
          <CitationContext value={renderCitation}>
            <LineFieldContext value={renderLineField}>
              {children}
              {places.dialog}
            </LineFieldContext>
          </CitationContext>
        </LinkContext>
      </PluginMentionContext>
    </LoftProvider>
  );
}
