import { useRouter } from "@tanstack/react-router";
import type { RouterHistory } from "@tanstack/react-router";
import { EllipsisIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";

import { TabHeaderEnd } from "#/components/dock/tabHeader.tsx";
import type { PanelProps } from "#/components/dock/DockTab.ts";
import { TabLook } from "#/components/dock/TabFrame.tsx";
import type { TabFrameProps } from "#/components/dock/TabFrame.tsx";
import { linkEntry } from "#/components/dock/tabMenu.ts";
import { tabNamed } from "#/components/dock/tabs.ts";
import { Holding } from "#/components/phone/Holding.tsx";
import { HeadTitle } from "#/components/phone/HeadTitle.tsx";
import { OpenSheet } from "#/components/phone/OpenSheet.tsx";
import { OpenButtonContext } from "#/components/phone/openButton.ts";
import { ThreadsButton } from "#/components/phone/ThreadsButton.tsx";
import { showTab } from "#/components/phone/turning.ts";
import { goBackWithin, isOpenedWithin } from "#/components/phone/wayBack.ts";
import { showConversation } from "#/dock/opening.ts";
import { useVisible } from "#/dock/panel.ts";
import { useDock } from "#/dock/useDock.ts";

const isOfConversation = ({ pathname, search }: RouterHistory["location"]) =>
  pathname.startsWith("/threads/") || new URLSearchParams(search).has("draft");

const titleOf = ({ title, head, own, link }: TabFrameProps) =>
  own === undefined && link === undefined ? (
    <HeadTitle title={title} head={head} />
  ) : (
    <Holding
      title={title}
      entries={() => [...(own?.() ?? []), "separator", linkEntry(link)]}
      className="flex min-w-0 flex-1 items-center gap-1"
    >
      {(open) => (
        <>
          <HeadTitle title={title} head={head} />
          {/* A link alone is no reason for a button: many a tab has it in a menu of its own. */}
          {own !== undefined && (
            <button
              type="button"
              aria-label="More"
              aria-haspopup="dialog"
              className="flex size-11 cursor-pointer items-center justify-center rounded-(--control-radius) text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent [&_svg]:size-5"
              onClick={open}
            >
              <EllipsisIcon aria-hidden />
            </button>
          )}
        </>
      )}
    </Holding>
  );

/**
 * Over a tab on a phone, which has no strip of them: what it is, its own buttons, and what else is open. The button before
 * it leads back to where it was opened from, the conversation first of all.
 */
function TabHead({ dock, api }: Pick<PanelProps, "dock" | "api">) {
  const isShown = useVisible(api);
  const { history } = useRouter();
  const isBeside = useDock(dock, () => dock.conversation() !== undefined && dock.conversation()?.id !== api.id);
  const Tab = tabNamed(api.component)?.Tab;
  useEffect(
    () =>
      isShown && isBeside
        ? goBackWithin(() => {
            if (isOpenedWithin()) {
              history.back();
              return true;
            }
            // The address is that of the conversation already, and the dock follows in a moment.
            if (isOfConversation(history.location)) {
              return false;
            }
            showConversation(dock);
            return true;
          })
        : undefined,
    [dock, isShown, isBeside, history],
  );
  return (
    <header className="flex select-none cramped:hidden h-(--strip-height) shrink-0 items-center gap-1 border-b ps-13 pe-1">
      <TabLook value={titleOf}>
        {Tab !== undefined && (
          <Tab
            api={api}
            containerApi={dock.api}
            params={dock.api.getPanel(api.id)?.params ?? {}}
            tabLocation="header"
            dock={dock}
          />
        )}
      </TabLook>
      {isShown && (
        <>
          <TabHeaderEnd group={api.group} />
          {api.component === "draft" && <ThreadsButton />}
          <OpenSheet dock={dock} group={api.group} className="h-11 rounded-(--control-radius) text-muted-foreground" />
        </>
      )}
    </header>
  );
}

interface TabOnPhoneProps extends Pick<PanelProps, "dock" | "api"> {
  readonly isPhone: boolean;
  readonly children: ReactNode;
}

/** Around each tab. A thread has a head of its own, which its conversation goes under. */
export function TabOnPhone({ isPhone, dock, api, children }: TabOnPhoneProps) {
  const isThread = api.component === "thread";
  const isConversation = isThread || api.component === "draft";
  const page = useRef<HTMLDivElement>(null);
  const isShown = useVisible(api);
  useLayoutEffect(() => {
    // What the dock has around it: that has the room, and is over others or under them.
    const frame = page.current?.closest<HTMLElement>(".dv-render-overlay") ?? null;
    if (isPhone && isShown && frame !== null) {
      showTab(frame, { id: api.id, isConversation });
    }
  }, [isPhone, isShown, api.id, isConversation]);
  return (
    <div ref={page} className={isPhone ? "relative flex size-full flex-col bg-background" : "contents"}>
      {isPhone && !isThread && <TabHead dock={dock} api={api} />}
      <OpenButtonContext
        value={isPhone && isThread ? <OpenSheet dock={dock} group={api.group} className="min-w-10.5" /> : null}
      >
        <div className={isPhone ? "min-h-0 flex-1" : "contents"}>{children}</div>
      </OpenButtonContext>
    </div>
  );
}
