import { useCheckForUpdate, useStartAllUpdates, useStartUpdate } from "@loft/client/queries/updates";
import { scriptCommand, scriptCommandForWindows } from "@loft/domain/ownTls";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { goesWithAll, LOFT_ITSELF } from "@loft/domain/Updatable";
import type { Updatable, UpdateDoing } from "@loft/domain/Updatable";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Fold } from "@loft/ui/Fold";
import { Button } from "@loft/ui/button";
import { Empty } from "@loft/ui/notes";
import { Command } from "@loft/ui/parts";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { cn } from "@loft/ui/utils";
import * as Duration from "effect/Duration";
import * as Plural from "@loft/utils/Plural";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRightIcon } from "lucide-react";
import { useState } from "react";

import { useSandboxFilter, WITH_UPDATE } from "#/components/environments/sandboxFilter.ts";
import { useShownSandboxes } from "#/components/environments/useSandboxes.ts";
import { toSettings, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { ReleaseNotes } from "#/components/settings/ReleaseNotes.tsx";
import { DoneButton } from "#/components/projects/ProjectRows.tsx";
import { noteStarted } from "#/connection/mayReload.ts";

/** Of the buttons that take the place of each other, and of how far it is: else the words beside them would break anew. */
const SAME_WIDTH = "min-w-24";

export const doingWords = (doing: UpdateDoing): string => {
  switch (doing._tag) {
    case "Waiting":
      return `Waits for ${Plural.count(doing.agents, "agent")} to finish`;
    case "Going":
      return doing.step;
    case "Later":
      return doing.when;
  }
};

/** What is to be known of one, in a line. */
const wordsOf = ({ newer, at, way, doing, problem, isUntested }: Updatable): string | undefined =>
  doing !== null
    ? doingWords(doing)
    : problem !== null
      ? newer === null
        ? problem
        : `Couldn't update: ${problem}`
      : newer === null
        ? undefined
        : way._tag === "Command" || way._tag === "Script"
          ? `Run this command on ${at ?? "its server"}`
          : isUntested === true
            ? "Loft wasn't tested with this version"
            : undefined;

const Progress = ({ part }: { readonly part: number }) => (
  <span
    role="progressbar"
    aria-valuenow={Math.round(part * 100)}
    className="flex h-7 w-24 items-center"
    // The bar alone says nothing to who cannot see it.
    aria-label="Progress"
  >
    <span className="block h-1 w-full overflow-hidden rounded-full bg-muted">
      <span className="block h-full bg-primary transition-[width] duration-1000" style={{ width: `${part * 100}%` }} />
    </span>
  </span>
);

/** The one thing to press for it, or how far it is. The same wherever it is shown. */
export function UpdateControl({ thing }: { readonly thing: Updatable }) {
  const { id, kind, name, at, newer, way, doing, problem } = thing;
  const start = useStartUpdate();
  const openSettings = useOpenSettings();
  const { place } = thing;
  if (doing?._tag === "Going" && doing.part !== null) {
    return <Progress part={doing.part} />;
  }
  if (newer === null || doing?._tag === "Later" || way._tag === "Command" || way._tag === "Script") {
    return null;
  }
  if (way._tag === "Look") {
    return place === null ? null : (
      <Button
        size="xs"
        variant="outline"
        className={SAME_WIDTH}
        onClick={() => {
          openSettings(place.page, place.row ?? undefined);
        }}
      >
        Review…
      </Button>
    );
  }
  const isWaiting = doing?._tag === "Waiting";
  const says = isWaiting || thing.waitMillis !== undefined ? "Update now" : problem === null ? "Update" : "Try again";
  return (
    <Button
      size="xs"
      variant="outline"
      className={SAME_WIDTH}
      aria-label={`${says}: ${at === null ? name : `${name} on ${at}`}`}
      isBusy={start.isPending || doing?._tag === "Going"}
      onClick={() => {
        if (kind === LOFT_ITSELF) {
          noteStarted();
        }
        start.mutate({ id, isNow: isWaiting }, { failed: `Couldn't update ${name}` });
      }}
    >
      {says}
    </Button>
  );
}

function WhatsNew({ notes }: { readonly notes: NonNullable<Updatable["notes"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0 pt-1">
      <Button
        size="xs"
        variant="ghost-muted"
        className="-ms-1.5"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <FoldChevron isOpen={open} className="size-3" />
        What's new
      </Button>
      <Fold open={open}>
        <div className="grid min-w-0 gap-2 py-2 text-sm">
          <ReleaseNotes {...notes} />
        </div>
      </Fold>
    </div>
  );
}

const remaining = (millis: number) => {
  const wait = Duration.millis(millis);
  return Duration.toDays(wait) >= 1
    ? Plural.count(Math.ceil(Duration.toDays(wait)), "day")
    : Duration.toHours(wait) >= 1
      ? Plural.count(Math.ceil(Duration.toHours(wait)), "hour")
      : Plural.count(Math.ceil(Duration.toMinutes(wait)), "minute");
};

function UpdatableRow({ thing }: { readonly thing: Updatable }) {
  const { id, name, at, version, newer, way, doing } = thing;
  const words = wordsOf(thing);
  const isGoing = doing?._tag === "Going";
  const command =
    newer === null || doing !== null
      ? undefined
      : way._tag === "Command"
        ? way.text
        : way._tag === "Script"
          ? (way.isForWindows === true ? scriptCommandForWindows : scriptCommand)(window.location.origin, way)
          : undefined;
  return (
    <SettingsRow
      id={id}
      title={at === null ? name : `${name} on ${at}`}
      description={
        // Its step is where the versions were, and these keep the room: the words change every few seconds.
        <span role="status" className="grid *:[grid-area:1/1]">
          <span className={cn(isGoing && "invisible")}>
            {version}
            {newer !== null && (
              <>
                {" "}
                <ArrowRightIcon aria-label="to" className="inline size-3" /> {newer}
              </>
            )}
            {thing.waitMillis !== undefined && ` · Waiting ${remaining(thing.waitMillis)}`}
            {thing.isPinned && doing === null && " · Manual only"}
            {words !== undefined && !isGoing && ` · ${words}`}
          </span>
          {isGoing && <span>{words}</span>}
        </span>
      }
      control={<UpdateControl thing={thing} />}
    >
      {thing.notes !== undefined && <WhatsNew key={newer} notes={thing.notes} />}
      {command !== undefined && (
        <div className="pt-1.5">
          <Command text={command} label="Copy the command" />
        </div>
      )}
    </SettingsRow>
  );
}

/** What is updated elsewhere, one by one: a line that leads there. */
function LeadingElsewhere() {
  const navigate = useNavigate();
  const [, setFilter] = useSandboxFilter();
  const sandboxes = useShownSandboxes().filter(({ hasChanged }) => hasChanged).length;
  return (
    <>
      {sandboxes > 0 && (
        <SettingsRow
          id={null}
          title={`${Plural.count(sandboxes, "sandbox", "sandboxes")} ${sandboxes === 1 ? "has" : "have"} a newer template`}
          onOpen={() => {
            setFilter(WITH_UPDATE);
            void navigate({ to: "/sandboxes", search: toSettings(undefined) });
          }}
        />
      )}
    </>
  );
}

interface UpdatableListProps {
  readonly part: SettingsPart;
  readonly things: ReadonlyArray<Updatable>;
}

const isNews = ({ newer, doing, problem }: Updatable) => newer !== null || doing !== null || problem !== null;

/** All that has versions: first what a person can do something about, and the rest out of the way. */
export function UpdatableList({ part, things }: UpdatableListProps) {
  const check = useCheckForUpdate();
  const startAll = useStartAllUpdates();
  const [showsRest, setShowsRest] = useState(false);
  const [news, rest] = [things.filter(isNews), things.filter((one) => !isNews(one))];
  return (
    <SettingsSection
      {...part}
      action={
        <>
          <Button
            size="xs"
            variant="outline"
            isBusy={check.isPending}
            onClick={() => {
              check.mutate(undefined, { failed: "Couldn't check for newer versions" });
            }}
          >
            Check
          </Button>
          <Button
            size="xs"
            disabled={!things.some(goesWithAll)}
            isBusy={startAll.isPending}
            onClick={() => {
              if (things.some((one) => one.kind === LOFT_ITSELF && goesWithAll(one))) {
                noteStarted();
              }
              startAll.mutate(undefined, { failed: "Couldn't update everything" });
            }}
          >
            Update all
          </Button>
        </>
      }
    >
      {news.length === 0 && <Empty>Everything is up to date.</Empty>}
      {news.map((thing) => (
        <UpdatableRow key={thing.id} thing={thing} />
      ))}
      <LeadingElsewhere />
      {rest.length > 0 && (
        <div>
          <DoneButton
            open={showsRest}
            onToggle={() => {
              setShowsRest(!showsRest);
            }}
          >
            {rest.length} up to date
          </DoneButton>
          <Fold
            open={showsRest}
            className="divide-y divide-border/50 border-t border-border/50 max-md:divide-y-0 max-md:border-0"
          >
            {rest.map((thing) => (
              <UpdatableRow key={thing.id} thing={thing} />
            ))}
          </Fold>
        </div>
      )}
    </SettingsSection>
  );
}
