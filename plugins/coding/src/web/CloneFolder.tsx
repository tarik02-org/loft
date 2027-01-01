import type { CredentialRef } from "@loft/domain/Credential";
import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import { RefPicker } from "@loft/plugin/kit/RefPicker";
import type { FolderWayProps } from "@loft/plugin/web/FolderWays";
import { PathField } from "@loft/plugin/kit/PathField";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { SEARCH_ROW, SearchField, SearchLine, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { Waiting } from "@loft/ui/Waiting";
import { Button } from "@loft/ui/button";
import { useClosedByBack } from "@loft/ui/closing";
import { MenuSearchInput } from "@loft/ui/menu";
import { useStart } from "@loft/plugin/client/start";
import { orTell, tell } from "@loft/plugin/client/tell";
import { bringsKeyboard, useIsPhone } from "@loft/ui/useIsPhone";
import { useSettledDown } from "@loft/ui/useSettledDown";
import { cn } from "@loft/ui/utils";
import * as PosixPath from "@loft/utils/PosixPath";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import { ArrowLeftIcon, CheckIcon, FolderGit2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

import { folderOf, isCloneProblem, isFolderName } from "../Clone.ts";
import type { CloneProblem } from "../Clone.ts";
import {
  useBranches,
  useClone,
  useCloneable,
  useKeysThere,
  useLastFolders,
  useLastKeys,
  useOverHttps,
  usePasted,
} from "../client/cloning.ts";
import type { Working } from "../client/cloning.ts";
import { SETTINGS, useOverview } from "../client/coding.ts";
import { KeyNeeded } from "./KeyNeeded.tsx";
import { accountName } from "../contract/Forge.ts";

const isNotFound = (error: unknown): error is CloneProblem => isCloneProblem(error) && error.reason === "NotFound";
const isKeyRefused = (error: unknown): error is CloneProblem => isCloneProblem(error) && error.reason === "NeedsKey";

/** More are found by their names. */
const MOST_SHOWN = 50;
/** Whoever writes an address pauses within it too, and a host is asked for the branches each time. */
const PAUSE_MILLISECONDS = 700;

const wordsOf = ({ what, percent }: Working): string =>
  what === null ? "Connecting" : percent === null ? what : `${what} · ${percent}%`;

/** Gets a folder by cloning a repository to where the person says: one of their accounts, or of any address. */
export function CloneFolder({ environmentId, folder, home, onChoose, onBack }: FolderWayProps) {
  const goTo = useGoTo();
  const { accounts, isPending: areAccountsAsked } = useOverview();
  const { data, error, isFetching } = useCloneable();
  const [words, setWords] = useState("");
  const [chosen, setChosen] = useState<string>();
  /** The folder that it goes into, as the person has written it, with its slash. */
  const [into, setInto] = useState<string>();
  /** What they call the new one, if not as the repository is called. */
  const [called, setCalled] = useState<string>();
  /** The branch that the person has chosen, and of which repository. */
  const [picked, setPicked] = useState<{ readonly of: string; readonly branch: string | null }>();
  /** The same for a key of SSH. */
  const [pickedKey, setPickedKey] = useState<{ readonly of: string; readonly ref: CredentialRef }>();
  const [step, setStep] = useState<Working>();
  const pasted = usePasted(words);

  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const shortOf = (path: string) => (PosixPath.isWithin(path, home) ? `~${path.slice(home.length)}` : path);
  /** It goes on without the box, and nobody chooses a folder then who may have chosen another one. */
  const clone = useClone(setStep, (path) =>
    isHere.current ? Effect.as(onChoose(path), undefined) : Effect.succeed(`Cloned to ${shortOf(path)}`),
  );
  const use = useChanging(onChoose);
  const begin = useStart();
  useClosedByBack(useIsPhone(), onBack);

  const sought = SearchWords.of(words);
  const found = (data?.repositories ?? []).filter(({ repository }) => SearchWords.areIn(repository, sought));
  const rows =
    pasted === undefined
      ? found
          .slice(0, MOST_SHOWN)
          .map(({ remote, repository, isPublic }) => ({ remote, name: repository, detail: isPublic ? "" : "Private" }))
      : [{ ...pasted, detail: "" }];
  const remote = pasted?.remote ?? chosen;
  const usual = remote === undefined ? "" : folderOf(remote);
  const { lastAt } = useLastFolders();
  // Who has gone somewhere means that folder.
  const base = folder === home ? (lastAt(environmentId) ?? home) : folder;
  const above = into ?? `${shortOf(base).replace(/\/$/, "")}/`;
  const whereTo = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (chosen !== undefined && !bringsKeyboard()) {
      whereTo.current?.focus();
    }
  }, [chosen]);
  const path = PosixPath.resolve(folder, home, `${above}${called?.trim() || usual}`);
  const name = PosixPath.name(path);
  const isReady = remote !== undefined && isFolderName(name);
  const isWritten = useSettledDown(words, PAUSE_MILLISECONDS) === words;
  const { lastFor } = useLastKeys();
  const own = pickedKey !== undefined && pickedKey.of === remote ? pickedKey.ref : lastFor(remote);
  const asked = pasted === undefined || isWritten ? remote : undefined;
  const { refs, isAsking, error: unread } = useBranches(environmentId, asked, own);
  const main = refs?.main ?? null;
  const branch = picked !== undefined && picked.of === remote ? picked.branch : main;
  const isBusy = clone.isPending || use.isPending;
  const isThere = isCloneProblem(clone.error) && clone.error.reason === "Same";
  const refusal = isBusy ? undefined : [clone.error, unread].find(isKeyRefused);
  const missing = isNotFound(unread) ? unread : undefined;
  const trouble = use.error ?? clone.error ?? refusal ?? missing ?? null;
  const keys = useKeysThere(environmentId, refusal !== undefined);
  // The only one there is needs no choice.
  const key = keys?.keys.find(({ ref }) => ref === own) ?? (keys?.keys.length === 1 ? keys.keys[0] : undefined);
  const wantsKey = refusal !== undefined && key === undefined && (keys?.keys.length ?? 0) > 0;
  const https = useOverHttps(remote);

  const forget = () => {
    clone.reset();
    use.reset();
  };
  const start = () => {
    if (isReady && !isBusy && !wantsKey && missing === undefined) {
      forget();
      setStep(undefined);
      const withKey = keys === undefined ? own : key?.ref;
      const wanted = {
        environmentId,
        folder: PosixPath.parent(path),
        name,
        remote,
        ...(branch === null || branch === main ? {} : { branch }),
        ...(withKey === undefined ? {} : { key: withKey }),
      };
      begin(
        clone.run(wanted).pipe(
          tell((elsewhere) => elsewhere),
          // Whoever is still here reads why in the box.
          // BOUNDARY: Choosing the cloned folder can fail with a Reason that has only a message, no tag.
          Effect.catchIf(
            () => isHere.current,
            () => Effect.void,
          ),
          orTell(`Couldn't clone ${name}`),
        ),
      );
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement> & { readonly preventBaseUIHandler?: () => void }) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      // It would send the message that this is about.
      event.preventDefault();
      event.stopPropagation();
      event.preventBaseUIHandler?.();
      start();
    } else if (event.key === "Backspace" && words === "" && !event.repeat) {
      event.preventDefault();
      onBack();
    }
  };

  return (
    <div role="group" aria-label="Clone a repository" className="flex max-h-[inherit] min-h-0 flex-col max-md:flex-1">
      <div className="flex shrink-0 items-center gap-1 px-2 pt-1.5 text-xs font-medium max-md:text-base">
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label="Back to the folders"
          className="max-md:size-10"
          onClick={onBack}
        >
          <ArrowLeftIcon />
        </Button>
        Clone a repository
      </div>
      <SearchList
        items={rows.map((one) => one.remote)}
        words={words}
        onWords={(next) => {
          setWords(next);
          forget();
        }}
      >
        <MenuSearchInput
          render={<SearchField />}
          autoFocus={!bringsKeyboard()}
          readOnly={isBusy}
          busy={isFetching && data === undefined}
          aria-label="Repository"
          placeholder="Name or address"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          onKeyDown={onKeyDown}
        />
        <div className="flex h-72 min-h-0 flex-col max-md:h-auto max-md:flex-1">
          {clone.isPending ? (
            <Waiting className="min-h-0 flex-1">
              {wordsOf(step ?? { _tag: "Works", what: null, percent: null })}
            </Waiting>
          ) : (
            <SearchRows aria-label="Repositories" className="min-h-0 flex-1 overflow-y-auto px-1 pb-1">
              {rows.map((one) => (
                <SearchRow
                  key={one.remote}
                  value={one.remote}
                  aria-current={one.remote === remote ? "true" : undefined}
                  className={SEARCH_ROW}
                  onClick={() => {
                    setChosen(one.remote);
                    forget();
                  }}
                >
                  <FolderGit2Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
                  <span className="min-w-0 flex-1 truncate">{one.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{one.detail}</span>
                  {one.remote === remote && <CheckIcon aria-hidden className="size-4 shrink-0" />}
                </SearchRow>
              ))}
              {pasted === undefined && found.length > MOST_SHOWN && (
                <SearchLine>There are more. Type a name to find a repository, or paste its address.</SearchLine>
              )}
              {rows.length === 0 && data !== undefined && accounts.length > 0 && (
                <SearchLine>No results. You can paste the address of another repository.</SearchLine>
              )}
              {!areAccountsAsked && accounts.length === 0 && pasted === undefined && (
                <SearchLine>
                  <span className="mb-2 block">
                    Paste an address, or connect an account to choose from its repositories.
                  </span>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      begin(goTo.settings(SETTINGS));
                    }}
                  >
                    Accounts
                  </Button>
                </SearchLine>
              )}
              {pasted === undefined && error !== null && <SearchLine>{error.message}</SearchLine>}
              {pasted === undefined &&
                data?.problems.map(({ accountId, detail }) => {
                  const account = accounts.find(({ id }) => id === accountId);
                  return (
                    <SearchLine key={accountId}>
                      {account === undefined ? detail : `${accountName(account)}: ${detail}`}
                    </SearchLine>
                  );
                })}
            </SearchRows>
          )}
          {trouble !== null && (
            <div
              role="alert"
              className="flex max-h-32 shrink-0 items-center gap-2 overflow-y-auto border-t px-3 py-1.5"
            >
              {refusal !== undefined && trouble === refusal ? (
                <KeyNeeded
                  says={refusal.message}
                  there={keys}
                  chosen={key?.ref}
                  onChoose={(ref) => {
                    if (remote !== undefined) {
                      setPickedKey({ of: remote, ref });
                      forget();
                    }
                  }}
                  onHttps={
                    https &&
                    (() => {
                      setWords(https.remote);
                      forget();
                    })
                  }
                />
              ) : (
                <>
                  <p
                    className={cn(
                      "min-w-0 flex-1 text-xs wrap-anywhere whitespace-pre-line",
                      !isThere && "text-error-foreground",
                    )}
                  >
                    {trouble.message}
                  </p>
                  {isThere && (
                    <Button
                      size="xs"
                      variant="outline"
                      isBusy={use.isPending}
                      onClick={() => {
                        use.mutate(path, { failed: SHOWN_HERE });
                      }}
                    >
                      Use this folder
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </SearchList>
      <form
        className="grid shrink-0 gap-2 border-t px-2 pt-2"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          start();
        }}
      >
        <PathField
          ref={whereTo}
          environmentId={environmentId}
          label="Clone to"
          folder={folder}
          home={home}
          value={`${above}${called ?? usual}`}
          name={usual}
          disabled={remote === undefined || isBusy}
          onChange={(next) => {
            const end = next.lastIndexOf("/") + 1;
            const last = next.slice(end);
            setInto(next.slice(0, end));
            setCalled(last === usual ? undefined : last);
            forget();
          }}
        />
        {/* What a finger may press reaches past the row, and the box around it would scroll for that. */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 overflow-clip pb-1.5 max-md:grid-cols-1">
          <RefPicker
            label="Branch"
            isLabeled={false}
            refs={refs}
            isAsking={isAsking}
            isOpen={remote !== undefined && !isBusy}
            chosen={branch}
            onChoose={(next) => {
              if (remote !== undefined) {
                setPicked({ of: remote, branch: next });
                forget();
              }
            }}
          />
          <Button
            type="submit"
            size="xs"
            isBusy={clone.isPending}
            disabled={!isReady || wantsKey || missing !== undefined}
          >
            Clone
          </Button>
        </div>
      </form>
    </div>
  );
}
