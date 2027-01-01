import { credentialNameOf, OWN_STORE, storeOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { Note } from "@loft/ui/notes";
import { SearchField, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { Spinner } from "@loft/ui/spinner";
import { Tip } from "@loft/ui/Tip";
import { bringsKeyboard } from "@loft/ui/useIsPhone";
import * as SearchWords from "@loft/utils/SearchWords";
import { FingerprintIcon, KeyRoundIcon, TimerIcon, VaultIcon } from "lucide-react";
import { useState } from "react";

import type { LoginHere } from "../Browser.ts";

/** Fewer are seen at once. */
const SEARCHED_FROM = 6;
const LABEL = "Find a login";
const SIGN = "size-3.5 shrink-0 text-muted-foreground";

interface LoginListProps {
  /** Those for the page, the one that is most likely wanted first. */
  readonly logins: ReadonlyArray<LoginHere>;
  /** The one that is being filled in. */
  readonly filling: CredentialRef | undefined;
  readonly problem: string | undefined;
  readonly onFill: (login: CredentialRef) => void;
}

/** The logins for a page, one of which is filled in by a press or with Enter. */
export function LoginList({ logins, filling, problem, onFill }: LoginListProps) {
  const [query, setQuery] = useState("");
  const isSearched = logins.length >= SEARCHED_FROM;
  const words = SearchWords.of(query);
  const found = logins.filter(({ ref, username }) => SearchWords.areIn(`${username ?? ""} ${ref}`, words));
  const hasPlaces = new Set(logins.map(({ ref }) => storeOf(ref))).size > 1;
  return (
    <div className="flex max-h-[min(--spacing(112),var(--available-height,100%))] min-h-0 flex-col">
      <SearchList
        items={found.map(({ ref }) => ref)}
        words={query}
        onWords={(next) => {
          if (isSearched) {
            setQuery(next);
          }
        }}
      >
        <SearchField
          autoFocus={!bringsKeyboard()}
          aria-label={LABEL}
          placeholder={LABEL}
          // Out of sight it is still what the arrows and Enter go to.
          className={
            isSearched
              ? "h-9 w-full shrink-0 border-b bg-transparent px-3 text-sm outline-none placeholder:text-placeholder max-md:h-11 max-md:text-base"
              : "sr-only"
          }
        />
        <SearchRows
          aria-label="Logins for this page"
          className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-1"
        >
          {found.map((login) => (
            <LoginRow
              key={login.ref}
              login={login}
              hasPlaces={hasPlaces}
              isFilling={login.ref === filling}
              onClick={() => {
                if (filling === undefined) {
                  onFill(login.ref);
                }
              }}
            />
          ))}
          {found.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>}
        </SearchRows>
      </SearchList>
      {problem !== undefined && (
        <div className="border-t px-3 py-2">
          <Note tone="bad" role="alert">
            {problem}
          </Note>
        </div>
      )}
    </div>
  );
}

interface LoginRowProps {
  readonly login: LoginHere;
  /** Whether the logins are kept in several places. */
  readonly hasPlaces: boolean;
  readonly isFilling: boolean;
  readonly onClick: () => void;
}

function LoginRow({ login, hasPlaces, isFilling, onClick }: LoginRowProps) {
  const { ref, username, hasPasskey, hasCode } = login;
  const PlaceIcon = storeOf(ref) === OWN_STORE ? KeyRoundIcon : VaultIcon;
  const name = hasPlaces ? credentialNameOf(ref) : ref.slice(ref.indexOf("/") + 1);
  return (
    <SearchRow
      value={ref}
      className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-start text-sm outline-none data-highlighted:bg-accent max-md:min-h-13 max-md:px-3 max-md:text-base"
      onClick={onClick}
    >
      {hasPlaces && <PlaceIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
      <span className="grid min-w-0 flex-1">
        <span className="truncate font-medium">{username ?? name}</span>
        {username !== null && <span className="truncate text-xs text-muted-foreground max-md:text-sm">{name}</span>}
      </span>
      {isFilling ? (
        <Spinner size="sm" />
      ) : (
        <>
          {hasPasskey && (
            <Tip says="Has a passkey">
              <FingerprintIcon role="img" aria-label="Has a passkey" className={SIGN} />
            </Tip>
          )}
          {hasCode && (
            <Tip says="Has codes">
              <TimerIcon role="img" aria-label="Has codes" className={SIGN} />
            </Tip>
          )}
        </>
      )}
    </SearchRow>
  );
}
