import { SHOWN_HERE } from "@loft/plugin/client/change";
import { ViewScope, useView } from "@loft/plugin/client/view";
import { Choice } from "@loft/ui/Choice";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@loft/ui/menu";
import { Said } from "@loft/ui/parts";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import * as Schema from "effect/Schema";
import { ChevronDownIcon, RefreshCwIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useChoose, useForgeAt, useIssues, useOverview, usePulls } from "../client/coding.ts";
import { ItemList, accountName } from "../contract/Forge.ts";
import type { Access, AccountId, ItemRef, RepositoryChoice } from "../contract/Forge.ts";
import { Items } from "./Items.tsx";
import type { ItemsListProps } from "./Items.tsx";
import { StateChoice } from "./listParts.tsx";
import { Avatar } from "./presentation.tsx";

const Kind = Schema.Literals(["pull", "issue"]);
const KINDS = [
  { id: "pull", name: "Pull requests" },
  { id: "issue", name: "Issues" },
] as const satisfies ReadonlyArray<{ readonly id: ItemRef["kind"]; readonly name: string }>;

interface RepositoryListProps extends Omit<ItemsListProps, "items" | "error"> {
  readonly choice: RepositoryChoice;
  readonly shown: boolean;
  /** Chooses another one. */
  readonly picker: ReactNode;
}

/** What there is in a repository that a project works in. */
export function RepositoryList({ choice, picker, shown, ...props }: RepositoryListProps) {
  const forge = useForgeAt(choice.address);
  const [chosen, setChosen] = useView("kind", Kind, "pull");
  const kinds = KINDS.filter(({ id }) =>
    id === "pull" ? forge?.can.includes("code") : forge?.can.includes("issues") && forge.issuesIn === "repository",
  );
  const kind = (kinds.find(({ id }) => id === chosen) ?? kinds[0])?.id ?? chosen;
  const [state, setState] = useView("state", ItemList, "open");
  const of = choice.accountId === null ? undefined : { accountId: choice.accountId, repository: choice.repository };
  const pulls = usePulls(of, state, shown && kind === "pull");
  const issues = useIssues(of, state, shown && kind === "issue");
  const list = kind === "pull" ? pulls : issues;
  return (
    <>
      <div className="@container flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border/60 px-2 py-1">
        <div className="flex min-w-0 items-center gap-2">
          {picker}
          <AccountPicker choice={choice} />
        </div>
        <div className="flex min-w-0 grow flex-wrap items-center gap-x-2 gap-y-1.5">
          {kinds.length > 1 && <Choice label="What" options={kinds} value={kind} onChange={setChosen} />}
          <span className="ml-auto flex shrink-0 items-center gap-1">
            <StateChoice value={state} onChange={setState} />
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="Refresh"
              title="Refresh"
              aria-busy={list.isFetching}
              disabled={of === undefined}
              onClick={() => {
                if (!list.isFetching) {
                  void list.refetch({ cancelRefetch: false });
                }
              }}
            >
              {list.isFetching ? <Spinner aria-label="Refreshing" /> : <RefreshCwIcon aria-hidden />}
            </Button>
          </span>
        </div>
      </div>
      {/* Each list is where it was. */}
      <ViewScope name={`${choice.address} ${choice.repository} ${kind} ${state}`}>
        {of === undefined ? (
          <Said error>{choice.problem}</Said>
        ) : (
          <Items items={list.data} error={list.error} {...props} />
        )}
      </ViewScope>
    </>
  );
}

const ACCESS = {
  write: "",
  read: "only reads",
  none: "cannot see it",
  // Hosts are asked about others only once the one that is used does not do.
  unknown: "",
} as const satisfies Record<Access, string>;

/** Whom Loft is in a repository. */
function AccountPicker({ choice }: { readonly choice: RepositoryChoice }) {
  const { accounts } = useOverview();
  const choose = useChoose();
  const current = accounts.find(({ id }) => id === choice.accountId);
  const options = choice.accounts.flatMap(({ id, access }) =>
    accounts.filter((account) => account.id === id).map((account) => ({ account, access })),
  );
  const label = current === undefined ? "No account" : accountName(current);
  const shown = (
    <>
      {current !== undefined && <Avatar person={current.person} />}
      <span className="hidden truncate @lg:inline">{current?.person.login ?? label}</span>
    </>
  );
  if (options.length < 2) {
    return (
      <Tip says={`As ${label}`}>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">{shown}</span>
      </Tip>
    );
  }
  return (
    <Menu>
      <Tip says={choose.error?.message ?? `As ${label}`}>
        <MenuTrigger
          render={<Button size="xs" variant="ghost-muted" disabled={choose.isPending} />}
          className="max-w-44 min-w-0 shrink"
          aria-label={`Account: ${label}`}
        >
          {shown}
          <ChevronDownIcon
            className={cn("size-3.5 shrink-0 opacity-70", choose.error !== null && "text-destructive")}
          />
        </MenuTrigger>
      </Tip>
      <MenuPopup align="start" className="max-w-96">
        <MenuRadioGroup
          value={choice.accountId}
          onValueChange={(id: AccountId) => {
            choose.mutate({ accountId: id, repository: choice.repository }, { failed: SHOWN_HERE });
          }}
        >
          {options.map(({ account, access }) => (
            <MenuRadioItem key={account.id} value={account.id} closeOnClick>
              <span className="flex min-w-0 items-center gap-2">
                <Avatar person={account.person} />
                <span className="truncate">{accountName(account)}</span>
                <span className="shrink-0 text-muted-foreground">{ACCESS[access]}</span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
