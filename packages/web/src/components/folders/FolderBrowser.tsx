import * as Effect from "effect/Effect";
import { KEYS } from "@loft/client/connection/keys";
import type { LookedInFolder } from "@loft/domain/ProjectFolder";
import {
  SEARCH_ROW,
  SearchField,
  SearchGroup,
  SearchLine,
  SearchList,
  SearchRow,
  SearchRows,
} from "@loft/ui/SearchList";
import { FolderWays } from "@loft/plugin/web/FolderWays";
import type { FolderWay } from "@loft/plugin/web/FolderWays";
import { Button } from "@loft/ui/button";
import { MenuSearchInput } from "@loft/ui/menu";
import { bringsKeyboard } from "@loft/ui/useIsPhone";
import { Waiting } from "@loft/ui/Waiting";
import { cn } from "@loft/ui/utils";
import { useQueryClient } from "@tanstack/react-query";
import { FolderIcon, FolderPlusIcon, GitBranchIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import { useShortcuts } from "@loft/client/commands/context";
import { Crumbs, GroupLabel, keepFocus } from "#/components/folders/browserParts.tsx";
import { AsleepNotice } from "#/components/environments/EnvironmentState.tsx";
import { TrustOffer } from "#/components/environments/TrustOffer.tsx";
import { readPasted } from "@loft/client/folders/folderBrowsing";
import type { FolderRow } from "@loft/client/folders/folderBrowsing";
import { useFolderBrowser } from "@loft/client/folders/useFolderBrowser";
import type { FolderBrowsing } from "@loft/client/folders/useFolderBrowser";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import { folderName, shortPath } from "@loft/client/files/folders";

/** From then on somebody may think that nothing comes any more. */
const LONG_MILLISECONDS = 5000;

interface FolderBrowserProps extends FolderBrowsing {
  /** What stands over it. A way of a plugin to get a folder has its own, and is there without this one. */
  readonly head?: ReactNode;
}

/**
 * Finds a folder of an environment. To go into one and to choose one are two things: a row is gone into, and only a
 * button that says so chooses.
 */
export function FolderBrowser({ head, ...browsing }: FolderBrowserProps) {
  const { environmentId, onChoose } = browsing;
  const browser = useFolderBrowser(browsing);
  const { home, above, text, say, go, all, isOld, row, first, makingToo, shown, take, isTaking, into } = browser;
  const { partsOf } = useShortcuts();
  /** With the folder it was pressed in, which counts whatever becomes of the connection. */
  const [way, setWay] = useState<{ readonly thing: FolderWay; readonly into: Pick<LookedInFolder, "path" | "home"> }>();
  const ways = addedTo(usePlugins().contributed, FolderWays);
  const cache = useQueryClient();
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement> & { readonly preventBaseUIHandler?: () => void }) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      // It would send the message that this is about, and go into the row.
      event.preventDefault();
      event.stopPropagation();
      event.preventBaseUIHandler?.();
      take(first);
    } else if (event.key === "Backspace" && text === "" && !event.repeat && above !== undefined) {
      event.preventDefault();
      go(above);
    } else if (event.key === "Tab" && !event.shiftKey && row !== undefined) {
      // As in a shell. With nothing to complete it goes on to the buttons.
      event.preventDefault();
      say(`${shortPath(row.path, home).replace(/\/$/, "")}/`);
    }
  };

  const drawn = (one: FolderRow, detail: string) => {
    const Icon = one.isRepository ? GitBranchIcon : FolderIcon;
    const own = browser.usedAt(one);
    return (
      <SearchRow
        key={one.path}
        value={one.path}
        className={cn(SEARCH_ROW, isOld(one) && "opacity-60")}
        onClick={() => {
          if (!isOld(one)) {
            go(one.path);
          }
        }}
      >
        <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
        <span className="min-w-0 shrink-0 truncate not-last:max-w-3/5">{one.name}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{detail}</span>
        {own !== undefined && (
          <Button
            size="xs"
            variant="outline"
            tabIndex={-1}
            aria-label={`Use ${one.name}`}
            disabled={isTaking}
            className="pointer-fine:invisible pointer-fine:group-hover:visible"
            onMouseDown={keepFocus}
            onClick={(event) => {
              event.stopPropagation();
              take(own);
            }}
          >
            Use
          </Button>
        )}
      </SearchRow>
    );
  };

  if (way !== undefined) {
    return (
      <way.thing.body
        environmentId={environmentId}
        folder={way.into.path}
        home={way.into.home}
        onChoose={(added) =>
          Effect.andThen(
            Effect.promise(() => cache.invalidateQueries({ queryKey: KEYS.lookedInFolder })),
            onChoose(added),
          )
        }
        onBack={() => {
          setWay(undefined);
        }}
      />
    );
  }
  return (
    <div className="flex max-h-[inherit] min-h-0 flex-col max-md:flex-1">
      {head}
      <Crumbs crumbs={browser.crumbs} above={above} onGo={go} />
      <SearchList
        // Elsewhere it begins with the first row again.
        key={browser.place}
        items={all.map((one) => one.path)}
        words={text}
        onWords={say}
        onHighlighted={browser.setHighlighted}
      >
        <MenuSearchInput
          render={<SearchField />}
          autoFocus={!bringsKeyboard()}
          busy={browser.isAsking}
          aria-label="Folder"
          placeholder="Name or path"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            const pasted = readPasted(event.clipboardData.getData("text/plain"));
            const { selectionStart, selectionEnd, value } = event.currentTarget;
            if (pasted !== undefined && selectionStart === 0 && selectionEnd === value.length) {
              event.preventDefault();
              say(pasted);
            }
          }}
        />
        <SearchRows aria-label="Folders" className="h-72 min-h-0 overflow-y-auto px-1 pb-1 max-md:h-auto max-md:flex-1">
          {browser.groups.map(({ name, isOfProjects, rows }) => (
            <SearchGroup key={String(isOfProjects)}>
              {name !== undefined && <GroupLabel>{name}</GroupLabel>}
              {rows.map(({ row: one, detail }) => drawn(one, detail))}
            </SearchGroup>
          ))}
          {browser.hasMore && <SearchLine>There are more. Type a name or a path to find a folder.</SearchLine>}
          {browser.isUnknown && <Asking name={browser.name} />}
          {browser.nothing !== undefined && <SearchLine>{browser.nothing}</SearchLine>}
          {browser.failed !== null &&
            (browser.canBeAsked ? (
              <SearchLine>
                <span className="mb-2 block wrap-anywhere">{browser.failed.message}</span>
                <span className="flex items-center justify-center gap-2">
                  <TrustOffer error={browser.failed} />
                  <Button size="xs" variant="outline" onClick={browser.askAgain}>
                    Try again
                  </Button>
                </span>
              </SearchLine>
            ) : (
              <AsleepNotice environmentId={environmentId} className="px-3 py-2" />
            ))}
        </SearchRows>
      </SearchList>
      {browser.trouble !== null && (
        <p role="alert" className="shrink-0 border-t px-3 py-1.5 text-xs wrap-anywhere text-error-foreground">
          {browser.trouble.message}
        </p>
      )}
      {browser.archive !== undefined && (
        // It keeps its room, so that nothing moves from one folder to the next.
        <p className={cn("shrink-0 px-3 py-1.5 text-xs text-muted-foreground", browser.archive.isKept && "invisible")}>
          The archive of this sandbox keeps only {browser.archive.folders.join(" and ")}.
        </p>
      )}
      {/* What a finger may press reaches past the row, and the box around it would scroll for that. */}
      <div className="flex shrink-0 items-center gap-2 overflow-clip border-t p-2">
        {ways.map(({ key, thing }) => (
          <Button
            key={key}
            size="xs"
            variant="ghost-muted"
            disabled={into === undefined || isTaking}
            onClick={() => {
              if (into !== undefined) {
                setWay({ thing, into });
              }
            }}
          >
            <thing.icon />
            {thing.label}
          </Button>
        ))}
        {makingToo !== undefined && (
          <Button
            size="xs"
            variant="ghost-muted"
            className="min-w-0 shrink"
            title={shortPath(makingToo.path, home)}
            disabled={isTaking}
            onClick={() => {
              take(makingToo);
            }}
          >
            <FolderPlusIcon />
            <span className="truncate">Create and use “{folderName(makingToo.path)}”</span>
          </Button>
        )}
        <Button
          size="xs"
          className="ms-auto min-w-0 shrink"
          title={shown?.tells}
          isBusy={isTaking}
          disabled={shown === undefined}
          onClick={() => {
            take(first);
          }}
        >
          <span className="truncate">{shown?.says ?? "Use this folder"}</span>
          <kbd aria-hidden className="font-sans opacity-75 pointer-coarse:hidden">
            {partsOf("Mod+Enter").join(" ")}
          </kbd>
        </Button>
      </div>
    </div>
  );
}

/** While nothing has come yet: a connection may take its time, and what is known can be chosen meanwhile. */
function Asking({ name }: { readonly name: string }) {
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setIsLong(true);
    }, LONG_MILLISECONDS);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);
  return (
    <Waiting className="h-full min-h-24">
      {isLong ? `${name} hasn't responded yet` : `Loading folders on ${name}…`}
    </Waiting>
  );
}
