import type { Project } from "@loft/domain/Project";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { useIsAway } from "@loft/plugin/client/known";
import { ViewScope, useView } from "@loft/plugin/client/view";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Button } from "@loft/ui/button";
import { Select } from "@loft/ui/select";
import * as Schema from "effect/Schema";

import { SETTINGS, useOverview, useRepositories, useTrackers } from "../client/coding.ts";
import { accountName } from "../contract/Forge.ts";
import type { Account, ItemRef, RepositoryChoice } from "../contract/Forge.ts";
import { RepositoryList } from "./RepositoryList.tsx";
import { TrackerList } from "./TrackerList.tsx";
import { Nothing, Unread } from "./listParts.tsx";
import { Logo } from "./presentation.tsx";

interface ListTabProps {
  readonly project: Project;
  readonly shown: boolean;
  readonly open: (ref: ItemRef) => TabAddress;
}

/** What a list can be of: a repository, or all that an account sees on a tracker. */
type Source =
  | { readonly _tag: "Repository"; readonly key: string; readonly address: string; readonly choice: RepositoryChoice }
  | { readonly _tag: "Tracker"; readonly key: string; readonly address: string; readonly account: Account };

const Chosen = Schema.NullOr(Schema.String);

/** What there is in the repositories that a project works in, and on trackers that it may use. */
export function ListTab({ project, shown, open }: ListTabProps) {
  const goTo = useGoTo();
  const start = useStart();
  const isAway = useIsAway();
  const { accounts } = useOverview();
  const repositories = useRepositories(project.id, shown);
  const trackers = useTrackers(project.id, shown);
  const [chosen, setChosen] = useView("source", Chosen, null);
  if (isAway && (accounts.length === 0 || repositories.data === undefined)) {
    return (
      <div className="flex h-full bg-background">
        <Unread error={null} />
      </div>
    );
  }
  if (accounts.length === 0) {
    return (
      <Nothing>
        No code host or issue tracker is connected yet.
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            start(goTo.settings(SETTINGS));
          }}
        >
          Add account
        </Button>
      </Nothing>
    );
  }
  const all: ReadonlyArray<Source> = [
    ...(repositories.data ?? []).map((choice) => ({
      _tag: "Repository" as const,
      key: `${choice.address} ${choice.repository}`,
      address: choice.address,
      choice,
    })),
    ...accounts
      .filter(({ id }) => trackers.data?.includes(id) === true)
      .map((account) => ({ _tag: "Tracker" as const, key: account.id, address: account.address, account })),
  ];
  const found = all.find(({ key }) => key === chosen);
  // Repositories and trackers come one after the other, and the first must not stand in for the one that was chosen.
  const isComing = chosen !== null && (repositories.isPending || trackers.isPending);
  const current = found ?? (isComing ? undefined : all[0]);
  const error = repositories.error ?? trackers.error;
  if (current === undefined) {
    return (
      <Nothing>
        {error === null
          ? isComing || repositories.data === undefined || trackers.data === undefined
            ? ""
            : "Repositories appear here once an agent works in them and Loft has an account on their host."
          : error.message}
      </Nothing>
    );
  }
  const rest = {
    shown,
    open,
    projectId: project.id,
    picker: <SourcePicker all={all} current={current} onChoose={setChosen} />,
  };
  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      {current._tag === "Repository" ? (
        <RepositoryList choice={current.choice} onRefused={repositories.refetch} {...rest} />
      ) : (
        <ViewScope key={current.key} name={current.key}>
          <TrackerList accountId={current.account.id} {...rest} />
        </ViewScope>
      )}
    </div>
  );
}

const hostOf = (address: string): string => new URL(address).host;

interface SourcePickerProps {
  readonly all: ReadonlyArray<Source>;
  readonly current: Source;
  readonly onChoose: (key: string) => void;
}

function SourcePicker({ all, current, onChoose }: SourcePickerProps) {
  const { accounts, forgeOf } = useOverview();
  const logoAt = (address: string) => {
    const forge = forgeOf(accounts.find((account) => account.address === address)?.kind);
    return forge && <Logo forge={forge} className="size-3.5" />;
  };
  const repositories = all.flatMap((one) =>
    one._tag === "Repository"
      ? [{ host: hostOf(one.address), option: [one.key, one.choice.repository, logoAt(one.address)] as const }]
      : [],
  );
  const trackers = all.flatMap((one) =>
    one._tag === "Tracker" ? [[one.key, accountName(one.account), logoAt(one.address)] as const] : [],
  );
  const byHost = Map.groupBy(repositories, ({ host }) => host);
  return (
    <Select
      aria-label="Repository"
      className="max-w-56 min-w-14 shrink border-transparent bg-transparent text-xs hover:bg-accent sm:h-7 sm:text-xs dark:bg-transparent"
      value={current.key}
      options={[
        ...(byHost.size > 1
          ? Array.from(byHost, ([heading, own]) => ({ heading, options: own.map(({ option }) => option) }))
          : repositories.map(({ option }) => option)),
        ...(trackers.length > 0 && repositories.length > 0
          ? [{ heading: "Issue trackers", options: trackers }]
          : trackers),
      ]}
      onChange={onChoose}
    />
  );
}
