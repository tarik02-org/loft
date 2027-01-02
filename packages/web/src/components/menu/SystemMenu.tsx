import { useShortcuts } from "@loft/client/commands/context";
import { heedOffers, offerOf } from "@loft/client/commands/offers";
import type { CommandId } from "@loft/client/commands/catalog";
import { useThreads } from "@loft/client/queries/lists";
import { useStanding } from "@loft/client/queries/together";
import type { AppMenuEntry, ShellAppMenu } from "@loft/domain/Shell";
import { useNavigate } from "@tanstack/react-router";
import * as Equal from "effect/Equal";
import { useEffect, useEffectEvent, useRef } from "react";

import { isLeftAlone } from "#/commands/leftAlone.ts";
import { isDialogOpen } from "#/commands/place.ts";
import { useMenuNow } from "#/components/menu/useMenuNow.ts";
import { useZoneChoice } from "#/components/zones/useZoneChoice.ts";
import { host } from "#/host/here.ts";
import type { HostAppMenu } from "#/host/Host.ts";

/** What changes at once is told at once, and an agent that writes has nothing told again and again. */
const MILLISECONDS = 200;
/** As many threads as the sign in the Dock has room for. */
const MOST = 8;
/** After these, something else may have the focus, and other commands count. */
const MOVES = ["focusin", "focusout", "pointerup", "keyup"] as const;

const NEW: CommandId = "thread.new";

/** Something that no command stands for, with what it does. */
interface Listed {
  readonly entry: AppMenuEntry;
  readonly run: () => void;
}

const listed = (id: string, label: string, isChecked: boolean | null, run: () => void): Listed => ({
  entry: { _tag: "Command", id, label, key: null, isEnabled: true, isChecked },
  run,
});

function Told({ menu }: { readonly menu: HostAppMenu }) {
  const { platform } = useShortcuts();
  const menuNow = useMenuNow();
  const navigate = useNavigate();
  const { zones, shown, show } = useZoneChoice();
  const threads = useThreads();
  const { waiting } = useStanding();
  const told = useRef<ShellAppMenu>(undefined);

  const ofZones =
    zones.length === 0
      ? []
      : [undefined, ...zones].map((zone) =>
          listed(`zone ${zone?.id ?? "all"}`, zone?.name ?? "All", zone?.id === shown?.id, () => {
            show(zone);
          }),
        );
  const asking = new Set(waiting);
  const ofThreads = threads
    .filter(({ id }) => asking.has(id))
    .slice(0, MOST)
    .map(({ id, title }) =>
      listed(`thread ${id}`, title, null, () => {
        void navigate({ to: "/threads/$threadId", params: { threadId: id } });
      }),
    );

  const tell = useEffectEvent(() => {
    const { menus, entriesOf } = menuNow(
      platform === "mac" ? "mac" : "system",
      isDialogOpen(),
      ofZones.map(({ entry }) => entry),
    );
    const next: ShellAppMenu = {
      menus,
      dock: [
        ...entriesOf([NEW]),
        ...(ofThreads.length === 0 ? [] : [{ _tag: "Separator" } as const]),
        ...ofThreads.map(({ entry }) => entry),
      ],
    };
    if (!Equal.equals(told.current, next)) {
      told.current = next;
      menu.tell(next);
    }
  });
  const run = useEffectEvent((id: string) => {
    // The page has had that key already.
    if (isLeftAlone()) {
      return;
    }
    const other = [...ofZones, ...ofThreads].find(({ entry }) => entry._tag === "Command" && entry.id === id);
    (other ?? offerOf(id, isDialogOpen()))?.run();
  });

  const soon = useRef<() => void>(undefined);
  useEffect(() => {
    let timer: number | undefined;
    const tellSoon = () => {
      timer ??= window.setTimeout(() => {
        timer = undefined;
        tell();
      }, MILLISECONDS);
    };
    soon.current = tellSoon;
    const unheed = heedOffers(tellSoon);
    for (const move of MOVES) {
      document.addEventListener(move, tellSoon, true);
    }
    return () => {
      window.clearTimeout(timer);
      unheed();
      for (const move of MOVES) {
        document.removeEventListener(move, tellSoon, true);
      }
      told.current = undefined;
      menu.tell(null);
    };
  }, [menu]);
  // What is drawn anew here has other zones, threads or keys.
  useEffect(() => {
    soon.current?.();
  });
  useEffect(
    () =>
      menu.heed((news) => {
        if (news._tag === "Chosen") {
          run(news.id);
        }
      }, false),
    [menu],
  );
  return null;
}

/** Keeps the system's menu as the page is. Windows has none that somebody would see. */
export function SystemMenu() {
  const { platform } = useShortcuts();
  return host.appMenu !== undefined && platform !== "windows" && <Told menu={host.appMenu} />;
}
