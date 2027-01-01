import { useEngineNames } from "@loft/client/queries/engineNames";
import { useProviderHealth } from "@loft/client/queries/models";
import { partsOf } from "@loft/domain/Model";
import type { Profile, ProfileId } from "@loft/domain/Profile";
import { Button } from "@loft/ui/button";
import { Input } from "@loft/ui/input";
import { State } from "@loft/ui/notes";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { Sheet } from "@loft/ui/Sheet";
import { useIsPhone } from "@loft/ui/useIsPhone";
import * as SearchWords from "@loft/utils/SearchWords";
import { ArrowDownIcon, ArrowRightIcon, ArrowUpIcon, ChevronDownIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { Fragment, useState } from "react";

interface BackupProfilesProps {
  readonly profiles: ReadonlyArray<Profile>;
  readonly order: ReadonlyArray<ProfileId>;
  readonly nameOf: (id: ProfileId) => string;
  readonly onChange: (order: ReadonlyArray<ProfileId>) => void;
}

const LABEL = "Edit backup profiles";

export function BackupProfiles(props: BackupProfilesProps) {
  const { order, nameOf } = props;
  const [open, setOpen] = useState(false);
  const phone = useIsPhone();
  const look = {
    "aria-label": LABEL,
    className: "max-w-[min(22rem,calc(100vw-3rem))] gap-1.5 px-2 text-sm",
  };
  const shown = (
    <>
      {order.length === 0 && (
        <>
          <PlusIcon aria-hidden />
          Add backup
        </>
      )}
      {order.slice(0, 2).map((id, index) => (
        <Fragment key={id}>
          {index > 0 && <ArrowRightIcon aria-hidden className="size-3.5" />}
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="grid size-4.5 shrink-0 place-items-center rounded-full bg-primary/10 text-xs text-primary">
              {index + 1}
            </span>
            <span className="truncate">{nameOf(id)}</span>
          </span>
        </Fragment>
      ))}
      {order.length > 2 && <span className="text-xs text-muted-foreground">+{order.length - 2}</span>}
      <ChevronDownIcon aria-hidden className="size-3.5" />
    </>
  );

  if (phone) {
    return (
      <>
        <Button {...look} variant="outline" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          {shown}
        </Button>
        <Sheet open={open} label={LABEL} onOpenChange={setOpen} isWhole>
          <Picker {...props} />
          <Button className="mx-3 mt-2" onClick={() => setOpen(false)}>
            Done
          </Button>
        </Sheet>
      </>
    );
  }

  return (
    <Popover>
      <PopoverTrigger render={<Button {...look} variant="outline" />}>{shown}</PopoverTrigger>
      <PopoverPopup aria-label={LABEL} padding="none" align="end" width="lg" className="w-112">
        <Picker {...props} />
      </PopoverPopup>
    </Popover>
  );
}

function Picker({ profiles, order, nameOf, onChange }: BackupProfilesProps) {
  const [search, setSearch] = useState("");
  const engineName = useEngineNames();
  const { data: issues = [] } = useProviderHealth();
  const words = SearchWords.of(search);
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const matches = (id: ProfileId) => {
    const profile = byId.get(id);
    const text =
      profile === undefined
        ? nameOf(id)
        : `${profile.name} ${profile.model} ${engineName(profile.engine)} ${profile.engine}`;
    return SearchWords.areIn(text, words);
  };
  const selected = order.filter(matches);
  const available = profiles.filter(({ id }) => !order.includes(id) && matches(id));
  const move = (id: ProfileId, at: number) => onChange(order.filter((one) => one !== id).toSpliced(at, 0, id));

  const details = (id: ProfileId) => {
    const profile = byId.get(id);
    const issue =
      profile &&
      issues.find(
        (one) =>
          one.model === profile.model || (one.model === null && one.provider === partsOf(profile.model).provider),
      );
    return (
      <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-start">
        <span className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium wrap-anywhere">{nameOf(id)}</span>
          {issue?.state === "auth_broken" && <State tone="bad">Sign-in failed</State>}
          {issue?.state === "cooling" && <State tone="warning">Cooling down</State>}
        </span>
        {profile && (
          <span className="text-xs font-normal wrap-anywhere text-muted-foreground">
            {profile.model} · {engineName(profile.engine)}
          </span>
        )}
      </span>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col sm:max-h-[min(30rem,var(--available-height))] w-full">
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
        <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <Input
          unstyled
          type="search"
          aria-label="Search profiles"
          placeholder="Search profiles, models or harnesses…"
          className="min-w-0 flex-1 text-base sm:text-sm [&_input]:px-0"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {search !== "" && (
          <Button variant="ghost" size="icon-sm" aria-label="Clear search" onClick={() => setSearch("")}>
            <XIcon aria-hidden />
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
        {selected.length > 0 && (
          <>
            <h3 className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">Backup order</h3>
            <ol aria-label="Backup order">
              {selected.map((id) => {
                const at = order.indexOf(id);
                const name = nameOf(id);
                return (
                  <li key={id} className="flex items-center gap-2 rounded-md py-2 pr-1 pl-2 hover:bg-muted/50">
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-medium text-primary">
                      {at + 1}
                    </span>
                    {details(id)}
                    <div className="flex gap-1 sm:gap-0.5">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Move ${name} up`}
                        disabled={at === 0}
                        onClick={() => move(id, at - 1)}
                      >
                        <ArrowUpIcon aria-hidden />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Move ${name} down`}
                        disabled={at === order.length - 1}
                        onClick={() => move(id, at + 1)}
                      >
                        <ArrowDownIcon aria-hidden />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Remove ${name}`}
                        onClick={() => onChange(order.filter((one) => one !== id))}
                      >
                        <XIcon aria-hidden />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </>
        )}
        {available.length > 0 && (
          <>
            {selected.length > 0 && <hr className="my-1" />}
            <h3 className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">Available profiles</h3>
            <ul aria-label="Available profiles">
              {available.map(({ id, name }) => (
                <li key={id}>
                  <Button
                    variant="ghost"
                    aria-label={`Add ${name}`}
                    className="h-auto w-full justify-start gap-2 px-2 py-2 whitespace-normal sm:h-auto"
                    onClick={() => {
                      onChange([...order, id]);
                      setSearch("");
                    }}
                  >
                    <PlusIcon aria-hidden className="mx-0! size-5" />
                    {details(id)}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
        {selected.length === 0 && available.length === 0 && (
          <p className="p-4 text-center text-sm text-muted-foreground">No matching profiles</p>
        )}
      </div>
    </div>
  );
}
