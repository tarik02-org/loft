import { useModels } from "@loft/plugin/client/known";
import { Button } from "@loft/ui/button";
import { MaskedName } from "@loft/ui/MaskedName";
import { Fold } from "@loft/ui/Fold";
import { FoldMark, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { useClient } from "../client/days.ts";
import { useAskedLimits } from "../client/limits.tsx";
import type { useLimits } from "../client/limits.tsx";
import { apart, nameOf, resetTime, usedWords } from "../client/limitWords.ts";
import type { KnownAccount, KnownProvider, Unknown } from "../client/limitWords.ts";
import { OLD_AFTER } from "../LimitRpcs.ts";
import type { AccountLimits, ProviderLimits } from "../LimitRpcs.ts";

/** From here on it is nearly full. */
const NEARLY = 0.8;

type Known = NonNullable<ReturnType<typeof useLimits>["data"]>;

/** Those of providers that are still there, and of those that were never heard, whether they are asked now. */
export function useShownLimits(known: Known | undefined): ReadonlyArray<ProviderLimits> {
  const there = new Set(useModels().map(({ provider }) => provider));
  const heard = known?.heard ?? [];
  const names = new Set([...heard.map(({ provider }) => provider), ...(known?.asked ?? [])]);
  return [...names]
    .filter((name) => there.has(name))
    .toSorted((one, other) => one.localeCompare(other))
    .map((provider) => ({ provider, accounts: heard.find((one) => one.provider === provider)?.accounts ?? [] }));
}

/** What was there before, for as long as something goes on: so nothing moves meanwhile. */
function useStill<Value>(value: Value, isGoingOn: boolean): Value {
  const [last, setLast] = useState(value);
  if (!isGoingOn && last !== value) {
    setLast(value);
  }
  return isGoingOn ? last : value;
}

/** How much is left of the limits of each provider. */
export function LimitsSection({ known: heard }: { readonly known: Known | undefined }) {
  const opened = useAskedLimits("page");
  const checked = useAskedLimits("check");
  const isAsking = opened.isFetching || checked.isFetching;
  const now = useNow();
  const { known, unknown } = apart(useShownLimits(useStill(heard, isAsking)), now);
  return (
    <SettingsSection
      id="limits"
      title="Limits"
      action={
        <Button
          size="xs"
          variant="outline"
          isBusy={isAsking}
          onClick={() => {
            void checked.refetch();
          }}
        >
          <RefreshCwIcon />
          Check
        </Button>
      }
    >
      {known.map((one) => (
        <ProviderRow key={one.provider} {...one} now={now} />
      ))}
      {unknown.length > 0 && <UnknownRow all={unknown} />}
    </SettingsSection>
  );
}

function ProviderRow({ provider, accounts, now }: KnownProvider & { readonly now: number }) {
  const alone = accounts.find(({ account }) => account === null);
  return (
    <SettingsRow id={null} title={provider} control={alone !== undefined && <Age limits={alone.limits} now={now} />}>
      <div className="grid gap-3 pt-1 pb-1">
        {accounts.map((one) => (
          <AccountRows key={one.account?.key ?? ""} {...one} now={now} />
        ))}
      </div>
    </SettingsRow>
  );
}

/** When the oldest of them was heard, if that is long ago. */
function Age({ limits, now }: Pick<KnownAccount, "limits"> & { readonly now: number }) {
  const heardAt = Math.min(...limits.map((limit) => limit.heardAt));
  return (
    now - heardAt > OLD_AFTER && (
      <span className="text-xs text-muted-foreground">As of {Elapsed.ago(heardAt, now)}</span>
    )
  );
}

/** All of which nobody knows how much is used, out of the way until somebody asks for it. */
function UnknownRow({ all }: { readonly all: ReadonlyArray<Unknown> }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <SettingsRow
      id={null}
      title="Unknown"
      mark={<FoldMark isOpen={isOpen} />}
      isExpanded={isOpen}
      onOpen={() => {
        setIsOpen(!isOpen);
      }}
      control={<span className="text-xs text-muted-foreground tabular-nums">{all.length}</span>}
    >
      <Fold open={isOpen}>
        <ul className="grid gap-1.5 ps-8 pt-1 pb-1 text-xs max-sm:text-sm">
          {all.map(({ provider, account, limit, problems }) => (
            <li
              key={[provider, account?.key, limit === null ? "" : nameOf(limit)].join("\n")}
              className="flex min-h-5 flex-wrap items-center gap-x-4 gap-y-0.5"
            >
              <span className="wrap-anywhere">{provider}</span>
              {account !== null && <AccountName of={account} />}
              {limit !== null && <span className="text-muted-foreground">{nameOf(limit)}</span>}
              <Problems all={problems} />
            </li>
          ))}
        </ul>
      </Fold>
    </SettingsRow>
  );
}

/** On a phone the bar is below the rest, and what is said of it goes below its name where both don't fit in one line. */
const ROW =
  "flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1 text-sm sm:grid sm:min-h-5 sm:justify-normal sm:grid-cols-[10rem_minmax(0,1fr)_5rem_8rem] sm:py-0 sm:text-xs";

function AccountName({ of: { key, masked } }: { readonly of: NonNullable<AccountLimits["account"]> }) {
  const client = useClient();
  return (
    <MaskedName
      masked={masked}
      read={client.accountName({ key })}
      className="justify-self-start text-xs text-muted-foreground max-md:text-sm"
    />
  );
}

const Problems = ({ all }: { readonly all: AccountLimits["problems"] }) =>
  all.map((problem) => (
    <p key={problem} className="basis-full text-xs text-warning-foreground max-sm:text-sm">
      {problem}
    </p>
  ));

const AccountRows = ({ account, limits, problems, now }: KnownAccount & { readonly now: number }) => (
  <div className="grid gap-1.5">
    {account !== null && (
      <div className="flex items-center justify-between gap-4">
        <AccountName of={account} />
        <Age limits={limits} now={now} />
      </div>
    )}
    <Problems all={problems} />
    {limits.map((limit) => (
      <LimitRow key={nameOf(limit)} limit={limit} now={now} />
    ))}
  </div>
);

interface LimitRowProps {
  readonly limit: KnownAccount["limits"][number];
  readonly now: number;
}

function LimitRow({ limit, now }: LimitRowProps) {
  const { used } = limit;
  const name = nameOf(limit);
  const reset = resetTime(limit, now);
  return (
    <div className={ROW}>
      <span className="wrap-anywhere">{name}</span>
      <span
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(used * 100)}
        aria-valuetext={usedWords(used)}
        className="h-1.5 overflow-hidden rounded-full bg-muted max-sm:order-1 max-sm:basis-full"
      >
        <span
          className={cn(
            "block h-full rounded-full",
            used >= 1 ? "bg-destructive" : used > NEARLY ? "bg-warning" : "bg-primary/70",
          )}
          style={{ width: `${used * 100}%` }}
        />
      </span>
      <span className="text-end tabular-nums max-sm:hidden">{usedWords(used)}</span>
      <span className="truncate text-end text-muted-foreground tabular-nums">
        <span className="sm:hidden">
          {usedWords(used)}
          {reset !== undefined && " · "}
        </span>
        {reset !== undefined && `Resets ${reset}`}
      </span>
    </div>
  );
}
