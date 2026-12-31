import type { Session } from "@aperture-browser/session-react";
import { Button } from "@loft/ui/button";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

import type { Browser, TabRef } from "../Browser.ts";
import { isNewer, ledPage, mayGo } from "../client/leading.ts";
import type { HeardMissed, LedPage } from "../client/leading.ts";
import type { Missed } from "../Port.ts";
import { blockedPage } from "../client/blocking.ts";
import { useWayOut } from "./WaysButton.tsx";
import {
  useAperture,
  useBlocked,
  useBrowsers,
  useMissed,
  useOpenPort,
  usePorts,
  useServers,
  useUnable,
} from "./aperture.ts";

/** While a page waits for somebody to listen, it is looked for that often. */
const SOON_MILLISECONDS = 2000;

const Over = ({ children }: { readonly children: ReactNode }) => (
  // Below the bar with the address, which stays in use. On a phone that is at the foot, or at the side.
  <div className="absolute inset-x-0 top-[2.3125rem] max-md:top-0 sideways:top-0 bottom-0 max-md:bottom-20 sideways:bottom-0 sideways:end-16 z-10 grid place-content-center justify-items-center gap-3 bg-background p-6 text-center text-sm text-muted-foreground">
    {children}
  </div>
);

/**
 * Over the foot of the page, where forms seldom are, and Aperture has nothing of its own: at the top it says who holds the
 * tab. The page stays as large as it is, and can be used around it.
 */
export const AtTheFoot = ({ children }: { readonly children: ReactNode }) => (
  <div className="pointer-events-none absolute inset-x-0 bottom-3 pointer-coarse:max-md:bottom-20 sideways:bottom-3 sideways:end-16 z-20 flex flex-col items-center gap-2 px-3">
    {children}
  </div>
);

const Notice = ({ children }: { readonly children: ReactNode }) => (
  <div
    role="status"
    className="pointer-events-auto flex max-w-full items-center gap-2 rounded-xl border bg-popover py-1.5 ps-3 pe-1.5 text-sm text-popover-foreground shadow-lg"
  >
    {children}
  </div>
);

interface OfPage {
  readonly of: TabRef;
  readonly session: Session;
}

/** A page of an environment, and what is known of it and its browser; nothing for any other. */
function useLed({ of: { id, tab }, session }: OfPage) {
  const { targets } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const url = targets.find((one) => one.tab === tab)?.url ?? "";
  const browser = useBrowsers().browsers.find((one) => one.id === id);
  const missed = useMissed(id);
  const { ports: all, lookedAt } = usePorts(browser?.projectId, missed.length > 0 ? { every: SOON_MILLISECONDS } : {});
  const led = ledPage(url, all);
  return browser === undefined || led === undefined ? undefined : { url, browser, missed, all, led, lookedAt };
}

/** The way out of the browser lets the page itself not through. */
function NoWayOut({ of: { id, tab }, session }: OfPage) {
  const { targets } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const url = targets.find((one) => one.tab === tab)?.url ?? "";
  const blocked = blockedPage(url, useBlocked(id));
  const { openWays } = useWayOut();
  return blocked === undefined ? null : (
    <Over>
      <p role="status" className="max-w-prose text-pretty wrap-anywhere">
        {blocked.why}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            session.go({ url });
          }}
        >
          Try again
        </Button>
        <Button size="sm" variant="outline" onClick={openWays}>
          Change connection
        </Button>
      </div>
    </Over>
  );
}

/** What is in the way of a page, in the place of the browser's own words. */
export const PageNotices = (page: OfPage) => (
  <>
    <NoWayOut {...page} />
    <NoPort {...page} />
  </>
);

function NoPort(page: OfPage) {
  const known = useLed(page);
  const unable = useUnable();
  const servers = useServers();
  if (known === undefined) {
    return null;
  }
  const { url, browser, missed, led, lookedAt } = known;
  if (unable.includes(browser.serverId)) {
    const server = servers?.find((one) => one.id === browser.serverId);
    return (
      <Over>
        <p>
          Browsers of <b className="font-medium">{new URL(server?.address ?? url).host}</b> can't reach environments.
        </p>
        <p>
          The person who runs it needs to turn on the feature <code>tunnel</code>.
        </p>
      </Over>
    );
  }
  const own = missed.find(({ name, port }) => name === led.at.name && port === led.number);
  return own === undefined ? null : (
    <InTheWay led={led} missed={own} lookedAt={lookedAt} browser={browser} onThere={() => page.session.go({ url })} />
  );
}

/** What else a page of an environment asks for, and only a person can let it have. */
export function PageWishes(page: OfPage) {
  const known = useLed(page);
  const wished = known?.missed.find(
    ({ why, name, port }) =>
      why === "notOpen" &&
      !(name === known.led.at.name && port === known.led.number) &&
      !mayGo(known.all.find((at) => at.name === name)?.ports.find((one) => one.port === port)),
  );
  return known === undefined || wished === undefined ? null : <Wish missed={wished} browser={known.browser} />;
}

interface OfBrowser {
  readonly browser: Pick<Browser, "projectId">;
}

function useOpening({ missed, browser }: OfBrowser & { readonly missed: Missed }) {
  const { forget } = useAperture();
  const open = useOpenPort();
  const { environmentId, port } = missed;
  return {
    isPending: open.isPending,
    openIt: (onOpen?: () => void) => {
      if (environmentId !== null) {
        open.mutate(
          { projectId: browser.projectId, environmentId, port },
          {
            failed: `Couldn't open port ${port}`,
            onSuccess: () => {
              forget(missed);
              onOpen?.();
            },
          },
        );
      }
    },
  };
}

interface InTheWayProps extends OfBrowser {
  readonly led: LedPage;
  readonly missed: HeardMissed;
  /** When the ports were looked at last. */
  readonly lookedAt: number;
  readonly onThere: () => void;
}

/** The page itself could not be had. It is asked for again as soon as it may be there. */
function InTheWay({ led: { at, number, port }, missed, lookedAt, browser, onThere }: InTheWayProps) {
  const { forget } = useAperture();
  const { isPending, openIt } = useOpening({ missed, browser });
  const isListening = port?.isListening === true && isNewer(lookedAt, missed);
  const isThere = isListening && mayGo(port);
  const goAgain = useEffectEvent(() => {
    forget(missed);
    onThere();
  });
  useEffect(() => {
    if (isThere) {
      goAgain();
    }
  }, [isThere]);
  if (missed.why === "away") {
    return (
      <Over>
        <p role="status">{`Couldn't reach ${at.name}.`}</p>
        <Button size="sm" variant="outline" onClick={goAgain}>
          Try again
        </Button>
      </Over>
    );
  }
  return isListening || missed.why === "notOpen" ? (
    <Over>
      <p role="status">{`Port ${number} on ${at.name} isn't open to browsers.`}</p>
      <Button
        size="sm"
        disabled={isPending}
        onClick={() => {
          openIt(onThere);
        }}
      >
        Open
      </Button>
    </Over>
  ) : (
    <Over>
      <p role="status">{`Nothing is listening on port ${number} on ${at.name}.`}</p>
    </Over>
  );
}

function Wish({ missed, browser }: OfBrowser & { readonly missed: Missed }) {
  const { forget } = useAperture();
  const { isPending, openIt } = useOpening({ missed, browser });
  const { name, port } = missed;
  return (
    <Notice>
      <p className="min-w-0">{`This page asks for port ${port} of ${name}.`}</p>
      <Button
        size="xs"
        variant="ghost-muted"
        onClick={() => {
          forget(missed);
        }}
      >
        Not now
      </Button>
      <Button
        size="xs"
        variant="outline"
        disabled={isPending}
        onClick={() => {
          openIt();
        }}
      >
        {`Open ${port}`}
      </Button>
    </Notice>
  );
}
