import { ApertureUIRoot, SessionProvider, SessionWorkbench } from "@aperture-browser/session-react";
import type { Session } from "@aperture-browser/session-react";
import "@aperture-browser/session-react/styles.css";
import { OWN_KEYS } from "@loft/plugin/web/ownKeys";
import { useEffect, useState, useSyncExternalStore } from "react";

import type { TabRef } from "../Browser.ts";
import { WithLoginsSheet } from "./LoginsButton.tsx";
import { AtTheFoot, PageNotices, PageWishes } from "./PageNotices.tsx";
import { TabContext } from "./TabContext.ts";
import { WithWays } from "./WaysButton.tsx";
import { contributions } from "./contributions.tsx";

/**
 * Each tab is one of Loft's, so there is no second strip. The rest is what Aperture lets its own pages do only: its lists
 * of files and recordings are requests that a page of another origin may not make, and its DevTools need more access
 * than a person here is given.
 */
const FEATURES = { tabs: false, files: false, recordings: false, devtools: false };

/** Whether somebody writes something, wherever that is. */
const isWriting = (): boolean => document.activeElement?.matches("input, textarea, [contenteditable='true']") === true;

interface WorkbenchProps {
  readonly of: TabRef;
  readonly session: Session;
  readonly reconnect: () => void;
  /** Whether the person is in this tab, so that what they type is for the page. */
  readonly active: boolean;
}

/** A tab of a browser, by a connection that goes on to other tabs after it. */
export default function Workbench({ of, session, ...rest }: WorkbenchProps) {
  const { connection, selected } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [now, setNow] = useState({ session, selected, round: 0 });
  if (now.session !== session || now.selected !== selected) {
    setNow({ session, selected, round: now.round + 1 });
  }
  if (connection.state === "open" && selected !== undefined && selected !== of.tab) {
    // The connection is on its way here from another tab, whose page and address must not be taken for this one's.
    return (
      <div className="size-full bg-background">
        <div className="h-9 border-b" />
      </div>
    );
  }
  return <Shown key={now.round} of={of} session={session} {...rest} />;
}

/**
 * Aperture's workbench takes the focus whenever it has another tab or connection, also while an agent works in it and
 * the person writes elsewhere. So it is another one each time, and comes up as something that cannot have the focus,
 * unless the person is in its tab.
 */
function Shown({ of, session, reconnect, active }: WorkbenchProps) {
  const [isInert, setIsInert] = useState(() => !active || isWriting());
  // By then all that is inside has asked for the focus, also where React runs effects twice.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setIsInert(false);
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div
      inert={isInert}
      role="presentation"
      // Where it is narrow, the address needs the room more than who is there.
      className="flex size-full flex-col [&_[data-compact]_[data-session-presence]]:hidden!"
      {...OWN_KEYS}
    >
      <TabContext value={of}>
        <div className="relative min-h-0 flex-1">
          <WithWays>
            <ApertureUIRoot theme="system">
              <SessionProvider session={session} reconnect={reconnect}>
                <WithLoginsSheet>
                  <SessionWorkbench features={FEATURES} contributions={contributions} />
                </WithLoginsSheet>
              </SessionProvider>
            </ApertureUIRoot>
            <PageNotices of={of} session={session} />
            <AtTheFoot>
              <PageWishes of={of} session={session} />
            </AtTheFoot>
          </WithWays>
        </div>
      </TabContext>
    </div>
  );
}
