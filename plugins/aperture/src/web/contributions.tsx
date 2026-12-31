import { showNotice, tabLabel, ToolbarButton, useSession, useSessionSnapshot } from "@aperture-browser/session-react";
import type { WorkbenchContribution } from "@aperture-browser/session-react";
import { Menu } from "@base-ui/react/menu";
import { UNSAID, useChanging } from "@loft/plugin/client/change";
import { useMessage } from "@loft/plugin/client/Message";
import { useStart } from "@loft/plugin/client/start";
import { useClosedByBack } from "@loft/ui/closing";
import { AtSignIcon, CameraIcon, ExternalLinkIcon, KeyRoundIcon, RouteIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import type { BrowserId } from "../Browser.ts";
import { mentionOf, PLUGIN } from "../mention.ts";
import { useAperture } from "./aperture.ts";
import { LoginsButton, useLoginsSheet } from "./LoginsButton.tsx";
import { MoreTabs } from "./MoreTabs.tsx";
import { PortsButton } from "./PortsButton.tsx";
import { useTab } from "./TabContext.ts";
import { useWayOut, WaysButton } from "./WaysButton.tsx";

// What Loft adds to Aperture's workbench. A picker of page elements would be one more: it hands over a `Capture` too.

/** As a message speaks of a browser's tab. */
const spokenOf = (id: BrowserId, tab: number, label: string) => ({
  plugin: PLUGIN,
  ...mentionOf(id, tab),
  label,
});

/** Puts a picture of the tab into the message. The server takes it, so that it is not a video's. */
function useAttachScreenshot() {
  const { id, tab } = useTab();
  const { client } = useAperture();
  const { attach } = useMessage();
  const start = useStart();
  const { mutate, isPending } = useChanging(() => client.shoot({ id, tab }), {
    onSuccess: ({ image, title, url }) => {
      const name = title === "" ? url : title;
      start(
        attach({
          title: `Screenshot of ${name}`,
          url,
          source: spokenOf(id, tab, name),
          text: "What the browser showed of this page, as far as it was in sight.",
          files: [{ name: "screenshot.png", type: "image/png", bytes: image }],
        }),
      );
    },
    onError: ({ message }) => {
      showNotice({ level: "error", message: "Couldn't take a screenshot", description: message });
    },
  });
  return {
    isPossible: !isPending,
    attachScreenshot: () => {
      // Aperture's own notice says it, in the browser that it is about.
      mutate(undefined, { failed: UNSAID });
    },
  };
}

/** The look of an item of Aperture's menus, which it does not export. */
const ITEM =
  "aperture:relative aperture:flex aperture:cursor-default aperture:items-center aperture:gap-1.5 aperture:rounded-md aperture:px-1.5 aperture:py-1 aperture:text-sm aperture:outline-hidden aperture:select-none aperture:data-disabled:pointer-events-none aperture:data-disabled:opacity-50 aperture:[&_svg]:pointer-events-none aperture:[&_svg]:shrink-0 aperture:[&_svg:not([class*='size-'])]:size-4";
/** In the sheet that a phone has for one. */
const IN_SHEET = `${ITEM} aperture:min-h-11 aperture:gap-3 aperture:rounded-lg aperture:px-3 aperture:text-[0.9375rem] aperture:[&_svg:not([class*='size-'])]:size-5`;
const IN_DROPDOWN = `${ITEM} pointer-coarse:min-h-9.5 aperture:data-highlighted:bg-accent aperture:data-highlighted:text-accent-foreground`;

function ScreenshotAction() {
  const { isPossible, attachScreenshot } = useAttachScreenshot();
  return (
    <ToolbarButton label="Attach screenshot to the message" disabled={!isPossible} onClick={attachScreenshot}>
      <CameraIcon />
    </ToolbarButton>
  );
}

function PageItemsIn({ look }: { readonly look: string }) {
  const { isPossible, attachScreenshot } = useAttachScreenshot();
  const { targets } = useSessionSnapshot();
  const { id, tab } = useTab();
  const { mention } = useMessage();
  const start = useStart();
  const target = targets.find((one) => one.tab === tab);
  return (
    <>
      <Menu.Item className={look} disabled={!isPossible} onClick={attachScreenshot}>
        <CameraIcon />
        Attach screenshot
      </Menu.Item>
      <Menu.Item
        className={look}
        disabled={target === undefined}
        onClick={() => {
          if (target !== undefined) {
            start(mention(spokenOf(id, tab, tabLabel(target))));
          }
        }}
      >
        <AtSignIcon />
        Mention in message
      </Menu.Item>
    </>
  );
}

const PageItems = () => <PageItemsIn look={IN_DROPDOWN} />;

/** The bar of a phone has no room for what stands beside the address elsewhere. */
function PhoneItems() {
  const openLogins = useLoginsSheet();
  const { openWays, name: way } = useWayOut();
  const wanted = useRef<() => void>(undefined);
  // The menu gives the focus back as it goes. What opens before that has it behind itself.
  useEffect(
    () => () => {
      wanted.current?.();
    },
    [],
  );
  return (
    <>
      {openLogins !== undefined && (
        <Menu.Item
          className={IN_SHEET}
          onClick={() => {
            wanted.current = openLogins;
          }}
        >
          <KeyRoundIcon />
          Fill in a login
        </Menu.Item>
      )}
      <Menu.Item
        className={IN_SHEET}
        onClick={() => {
          wanted.current = openWays;
        }}
      >
        <RouteIcon />
        {`Connects through ${way ?? "Aperture directly"}`}
      </Menu.Item>
      <PageItemsIn look={IN_SHEET} />
    </>
  );
}

/** Has the way back of a phone close the menu that this is in. */
function ClosedByBack() {
  useClosedByBack(true, () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  return null;
}

/** Aperture offers these only with its own strip of tabs. The session goes on to the new one, which Loft then shows. */
function LinkItems() {
  const session = useSession();
  const { menu } = useSessionSnapshot();
  const { tab } = useTab();
  const items = [
    { label: "Open link in new tab", url: menu?.link },
    { label: "Open picture in new tab", url: menu?.image },
  ];
  return items.map(
    ({ label, url }) =>
      url !== undefined && (
        <Menu.Item
          key={label}
          className={IN_DROPDOWN}
          onClick={() => {
            session.go({ url }, { newTab: true, after: tab });
          }}
        >
          <ExternalLinkIcon />
          {label}
        </Menu.Item>
      ),
  );
}

const GROUP = "loft";
export const contributions: ReadonlyArray<WorkbenchContribution> = [
  { id: "loft.logins", slot: "toolbar.actions", order: 5, component: LoginsButton },
  { id: "loft.ports", slot: "toolbar.actions", order: 10, component: PortsButton },
  { id: "loft.ways", slot: "toolbar.actions", order: 20, component: WaysButton },
  { id: "loft.screenshot", slot: "toolbar.actions", order: 50, component: ScreenshotAction },
  { id: "loft.more", slot: "toolbar.end", order: 50, component: MoreTabs },
  { id: "loft.link", slot: "menu.page", group: "link", order: 90, component: LinkItems },
  { id: "loft.page", slot: "menu.page", group: GROUP, order: 350, component: PageItems },
  { id: "loft.phone", slot: "menu.phone", group: GROUP, order: 50, component: PhoneItems },
  { id: "loft.back", slot: "menu.phone", group: GROUP, order: 60, component: ClosedByBack },
  { id: "loft.back", slot: "menu.page", group: GROUP, order: 360, component: ClosedByBack },
];
