import { Mentions } from "@loft/plugin/web/Mentions";
import type { FoundPage } from "@loft/plugin/web/Mentions";
import { makeTab } from "@loft/plugin/web/Tab";
import type { TabLabel } from "@loft/plugin/web/Tab";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { GlobeIcon } from "lucide-react";
import type { ReactNode } from "react";

import { BROWSER_TAB, CHOOSE_TAB, OPENING_TAB, SESSION_TAB, browserAt, newTabAt } from "../client/addresses.ts";
import type { OfBrowser } from "../client/addresses.ts";
import { isOfEnvironment } from "../client/leading.ts";
import { hostOf, titleOf } from "../client/pages.ts";
import { isAtAperture, sessionAtAddress } from "../client/sessionLinks.ts";
import { idOfSession, MENTIONED, PLUGIN, SESSION, browserOfMention, sessionOfMention } from "../mention.ts";
import { BrowserAction, BrowserPreview } from "./BrowserAction.tsx";
import { BrowserChoices } from "./BrowserChoices.tsx";
import { KeptBrowser } from "./KeptBrowser.tsx";
import { PageIcon } from "./PageIcon.tsx";
import { useBrowserTab, useBrowsers, useServers, within } from "./aperture.ts";
import type { Aperture } from "./aperture.ts";

const BrowserTab = later(() => import("./BrowserTab.tsx").then((file) => file.BrowserTab));
const OpeningTab = later(() => import("./BrowserTab.tsx").then((file) => file.OpeningTab));
const SessionTab = later(() => import("./BrowserTab.tsx").then((file) => file.SessionTab));
const ChooseTab = later(() => import("./ChooseTab.tsx").then((file) => file.ChooseTab));

const ICON = <GlobeIcon className="size-3.5 shrink-0" />;

/** The kinds of tabs there are: one for each tab of a browser, one on its way to that, and the list of browsers. */
export const makeTabs = (aperture: Aperture) => {
  const inAperture = within(aperture);
  const browser = makeTab(BROWSER_TAB, {
    kindLabel: { title: "Browsers", icon: GlobeIcon },
    render: ({ params, shown, active, become }) =>
      inAperture(<BrowserTab of={params} shown={shown} active={active} become={become} />),
    Label: ({ params, children }) => inAperture(<BrowserLabel of={params}>{children}</BrowserLabel>),
    onClose: ({ id, tab }) => {
      if (tab !== undefined) {
        aperture.close({ id, tab });
      }
    },
    closesForAll: ({ id, tab }) =>
      tab !== undefined && aperture.isShared({ id, tab })
        ? () => {
            aperture.closeForAll({ id, tab });
          }
        : undefined,
    comesBack: aperture.back,
    keeps: { by: ({ id }) => id, Kept: (props) => inAperture(<KeptBrowser {...props} />) },
  });
  const opening = makeTab(OPENING_TAB, {
    render: ({ params, project, become }) => inAperture(<OpeningTab of={params} project={project} become={become} />),
    Label: ({ params: { url }, children }) =>
      children({ title: url === null ? "New tab" : (hostOf(url) ?? url), icon: ICON, link: url ?? undefined }),
    onClose: ({ key }) => {
      aperture.abandon(key);
    },
    // It opens once for each key, and that one is closed as soon as it is there.
    comesBack: ({ browserId, url }) => Effect.succeed(newTabAt({ browserId, url })),
  });
  const choose = makeTab(CHOOSE_TAB, {
    render: ({ project, shown, become }) =>
      inAperture(
        <ChooseTab
          project={project}
          shown={shown}
          onChosen={(id) => {
            become(browserAt({ id }));
          }}
        />,
      ),
    Label: ({ children }) => children({ title: "Browsers", icon: ICON }),
    entry: {
      title: "Browser",
      isNew: true,
      icon: GlobeIcon,
      params: {},
      Choices: (props) => inAperture(<BrowserChoices {...props} />),
    },
  });
  const session = makeTab(SESSION_TAB, {
    render: ({ params, project, become }) => inAperture(<SessionTab of={params} project={project} become={become} />),
    Label: ({ children }) => children({ title: "Browser", icon: ICON }),
  });
  const page = Mentions.add({
    kind: MENTIONED,
    CallAction: ({ id, open }) => <BrowserAction of={browserOfMention(id)} open={open} />,
    CallPreview: ({ id }) => <BrowserPreview of={browserOfMention(id)} client={aperture.client} />,
    // A message keeps what the page was called when it was written.
    Label: ({ written, children }) => children({ title: written, icon: ICON }),
    tab: (id) => browserAt(browserOfMention(id)),
  });
  // A link to a port of an environment leads to nothing in the person's own browser, so it opens in one here.
  const address = Mentions.add({
    kind: "address",
    Label: ({ id, children }) => children({ title: id, icon: ICON }),
    tab: (url) => (isOfEnvironment(url) ? newTabAt({ url }) : undefined),
    Page: ({ address: url, children }) => inAperture(<OwnAddress url={url}>{children}</OwnAddress>),
  });
  // So does one to a session, whoever has made it.
  const ofSession = Mentions.add({
    kind: SESSION,
    Label: ({ written, children }) => children({ title: written, icon: ICON }),
    tab: (id) => {
      const of = sessionOfMention(id);
      return of && SESSION_TAB.at(of);
    },
    Page: ({ address: url, children }) => inAperture(<OwnSession url={url}>{children}</OwnSession>),
  });
  return {
    inAperture,
    kinds: [browser, opening, session, choose],
    mentions: Layer.mergeAll(page, address, ofSession),
  };
};

interface OwnAddressProps {
  readonly url: string;
  readonly children: (page: FoundPage | undefined) => ReactNode;
}

function OwnAddress({ url, children }: OwnAddressProps) {
  const servers = useServers() ?? [];
  // An Aperture may be at such an address itself.
  const isPort = isOfEnvironment(url) && !isAtAperture(url, servers);
  return children(servers.length > 0 && isPort ? { id: url, name: url } : undefined);
}

/** The end of its ID, which tells it from others. */
const END = 6;

function OwnSession({ url, children }: OwnAddressProps) {
  const { isOff } = useTurnedOff(PLUGIN);
  const of = sessionAtAddress(url, useServers() ?? []);
  return children(
    of === undefined || isOff(of.serverId)
      ? undefined
      : { id: idOfSession(of), name: `Browser …${of.sessionId.slice(-END)}` },
  );
}

function BrowserLabel({
  of: { id, tab },
  children,
}: {
  readonly of: OfBrowser;
  readonly children: (label: TabLabel) => ReactNode;
}) {
  const { browsers } = useBrowsers();
  // No tab has a negative number.
  const page = useBrowserTab({ id, tab: tab ?? -1 });
  const name = browsers.find((one) => one.id === id)?.label ?? "Browser";
  return children({ title: page === undefined ? name : titleOf(page), icon: <PageIcon of={page} />, link: page?.url });
}
