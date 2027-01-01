import { LevelSelect } from "#/components/settings/LevelSelect.tsx";
import { LEVELS, LEVEL_HINTS, matching, severalOf } from "@loft/client/equipment/equipment";
import { useRenameEquipment } from "@loft/client/queries/equipment";
import { useEquipment } from "@loft/client/queries/lists";
import { EVERYTHING, everyOf, kindOf, levelOf, nameOf } from "@loft/domain/Equipment";
import type { Level, Levels, Mains, SaidOf } from "@loft/domain/Equipment";
import { levelIn, saidToPeople } from "@loft/domain/Instance";
import type { Instance } from "@loft/domain/Instance";
import type * as Settings from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import type { ZoneId } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import { MenuButton } from "@loft/ui/ContextMenu";
import { ShownThing } from "@loft/ui/ShownThing";
import type { Fold } from "@loft/ui/Things";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { Empty, Note, State } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { FoldMark, fromOrReset, ListFilter, SettingsRow, SettingsSection, sourceName } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { cn } from "@loft/ui/utils";
import * as Plural from "@loft/utils/Plural";
import { EllipsisIcon, PencilIcon } from "lucide-react";
import { useContext, useState } from "react";

import { PresetPlace, useStoredSettings } from "#/components/settings/place.tsx";
import { useFoldedGroups } from "#/components/settings/foldedGroups.ts";

/** From so many on they are searched. */
const MANY = 8;
/** This place among those above it, which is told from them by itself: any of them may be called the same. */
export const HERE: Settings.Source = { kind: "global", id: null, name: "" };

const OF: Readonly<Record<SaidOf, (several: string) => string>> = {
  instance: () => "",
  // The row of the group says so itself.
  group: () => "",
  kind: (several) => `, for all ${several}`,
  everything: () => ", for everything",
};
/** Which place said a level, and whether it spoke of all of a kind, after "From"; nothing if none did. */
const saidBy = (source: Settings.Source | undefined, of: SaidOf, several: string) =>
  source === undefined
    ? {}
    : {
        from: `${source === HERE ? "here" : sourceName(source)}${OF[of](several)}`,
        // Whoever is here already needs no way.
        ...(source === HERE ? {} : { source }),
      };

interface EquipmentTableProps {
  readonly part: SettingsPart;
  readonly own: Levels;
  readonly mains: Mains;
  /** What the places above this one say. */
  readonly inherited: Settings.Resolved;
  /** Which agents have there, on which the levels of their skills depend. */
  readonly plugins: Settings.Resolved["plugins"];
  /** The zone of the place; none if it is for all of them. */
  readonly zoneId: ZoneId | undefined;
  readonly onChange: (change: { readonly equipment: Levels } | { readonly mains: Mains }) => void;
}

interface LevelRowProps {
  /** For links: the ref of an instance. */
  readonly id?: string;
  readonly title: string;
  readonly words?: string;
  readonly description?: string | undefined;
  readonly problem?: string | null;
  /** What is said here; nothing if it is from elsewhere. */
  readonly said: Level | undefined;
  readonly isChanged?: boolean;
  readonly level: Level;
  readonly from?: string;
  /** The place that `from` names. */
  readonly source?: Settings.Source;
  readonly onSay: (level: Level | undefined) => void;
  readonly onRename?: (() => void) | undefined;
  readonly isKind?: boolean;
  /** For one that others belong to. */
  readonly fold?: Fold;
}

function LevelRow({
  id,
  title,
  words = "",
  description,
  problem = null,
  said,
  isChanged,
  level,
  from,
  source,
  onSay,
  onRename,
  isKind,
  fold,
}: LevelRowProps) {
  return (
    <SettingsRow
      id={id ?? null}
      title={title}
      words={`${words} ${LEVELS[level]}`}
      description={
        description === undefined || description === "" ? undefined : (
          <span className="line-clamp-2">{description}</span>
        )
      }
      mark={fold && <FoldMark isOpen={fold.isOpen} />}
      onOpen={fold?.onToggle}
      isExpanded={fold?.isOpen}
      state={problem === null ? undefined : <State tone="warning">Not working</State>}
      {...fromOrReset(source?.enforced ? undefined : said, from, () => {
        onSay(undefined);
      })}
      source={source}
      isChanged={isChanged}
      control={
        <>
          <LevelSelect
            label={isKind === true ? `Default: ${title}` : `For agents: ${title}`}
            isSaid={said !== undefined}
            level={level}
            onSay={onSay}
          />
          {onRename !== undefined && (
            <MenuButton
              entries={[{ label: "Rename…", icon: PencilIcon, onSelect: onRename }]}
              render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${title}`} />}
            >
              <EllipsisIcon />
            </MenuButton>
          )}
        </>
      }
    >
      {problem !== null && (
        <div className="pt-1.5">
          <Note tone="warning">{problem}</Note>
        </div>
      )}
    </SettingsRow>
  );
}

interface GroupRow extends NonNullable<Instance["group"]> {
  readonly count: number;
}
/** Each group with those in it below, and then those that are in none. */
function byGroup(all: ReadonlyArray<Instance>): ReadonlyArray<GroupRow | Instance> {
  const rows: Array<GroupRow | Instance> = [];
  const groups = [...Map.groupBy(all, ({ group }) => group?.key).values()];
  for (const those of groups.toSorted((one, other) =>
    (one[0]?.group?.name ?? "").localeCompare(other[0]?.group?.name ?? ""),
  )) {
    const group = those[0]?.group;
    if (group !== undefined) {
      rows.push({ ...group, count: those.length }, ...those);
    }
  }
  return [...rows, ...all.filter(({ group }) => group === undefined)];
}

/** All that threads can work with, and how usual each is here: `docs/internals/equipment.md`. */
export function EquipmentTable({ part, own, mains, inherited, zoneId, plugins, onChange }: EquipmentTableProps) {
  const isPreset = useContext(PresetPlace) !== undefined;
  const stored = useStoredSettings().equipment;
  const equipment = useEquipment();
  const isSearched = useIsSearched();
  const [written, setQuery] = useState("");
  const query = isSearched ? "" : written;
  const { id: cameFor } = useContext(ShownThing);
  const [renaming, setRenaming] = useState<Instance>();
  const folded = useFoldedGroups();
  const offered = equipment.filter(
    ({ zones, isTemporary }) => !isTemporary && (zoneId === undefined || isIn(zones, zoneId)),
  );
  const say = (name: string, level: Level | undefined) => {
    onChange({ equipment: withSaid(own, { [name]: level }) });
  };
  /** With what is said here among the places above. */
  const together = {
    equipment: [
      ...inherited.equipment.filter(({ source }) => !source.enforced),
      { source: HERE, value: own },
      ...inherited.equipment.filter(({ source }) => source.enforced),
    ],
    plugins,
  };
  const like = new Set(
    matching(
      offered.map((instance) => ({ instance })),
      query,
    ).map(({ instance }) => instance),
  );
  // One that somebody came for is shown whatever they have looked for before.
  const found = offered.filter((instance) => like.has(instance) || instance.ref === cameFor);
  const known = new Set<string>(equipment.map(({ ref }) => ref));
  const strangers = Object.keys(own).filter((name) => !name.endsWith("*") && !known.has(name));
  const usual = levelOf(together.equipment, `${EVERYTHING}/${EVERYTHING}`);
  /** What is looked for is shown wherever it is. */
  const isOpen = (group: string) => isSearched || query !== "" || !folded.has(group);
  return (
    <SettingsSection
      {...part}
      more="Shows what is in this zone. Project settings override zone settings, and zone settings override general ones."
      filter={
        // As long as it hides some, there has to be a way to take it back.
        (offered.length > MANY || query !== "") &&
        !isSearched && <ListFilter label="Search equipment" value={query} onChange={setQuery} />
      }
    >
      {query === "" && (
        <LevelRow
          isKind
          title="Everything"
          description={`${LEVEL_HINTS[usual.level]}. Applies to everything not set below.`}
          isChanged={stored?.[EVERYTHING] !== undefined}
          said={own[EVERYTHING]}
          level={usual.level}
          {...saidBy(usual.source, "instance", "")}
          onSay={(level) => {
            say(EVERYTHING, level);
          }}
        />
      )}
      {[...Map.groupBy(found, ({ ref }) => kindOf(ref))].map(([kind, all]) => {
        const [first] = all;
        if (first === undefined) {
          return null;
        }
        const several = severalOf(first);
        // As one of that kind is that nothing speaks of.
        const ofKind = levelOf(together.equipment, `${kind}/${EVERYTHING}`);
        const main = mains[kind] ?? inherited.mains.get(kind)?.value;
        return (
          <section key={kind} aria-label={several} className="divide-y divide-border/50">
            <div className="bg-muted/72">
              <LevelRow
                isKind
                title={`All ${several}`}
                isChanged={stored?.[everyOf(kind)] !== undefined}
                said={own[everyOf(kind)]}
                level={ofKind.level}
                {...saidBy(ofKind.source, ofKind.of === "instance" ? "kind" : ofKind.of, several)}
                onSay={(level) => {
                  say(everyOf(kind), level);
                }}
              />
            </div>
            <div className={cn("divide-y divide-border/50", !isSearched && "ps-4")}>
              {first.canBeMain && all.length > 1 && (
                <SettingsRow
                  id={null}
                  title={`Default ${first.kindName}`}
                  description="Used when an agent doesn't say which one."
                  {...fromOrReset(mains[kind], inherited.mains.get(kind)?.source, () => {
                    onChange({ mains: withSaid(mains, { [kind]: undefined }) });
                  })}
                  control={
                    <Select<Instance["ref"] | "">
                      aria-label={`Default of ${several}`}
                      className={cn("w-40", mains[kind] === undefined && "text-muted-foreground")}
                      options={[
                        ...(main === undefined ? [["", "None"] as const] : []),
                        ...all.map(({ ref, title = nameOf(ref) }) => [ref, title] as const),
                      ]}
                      value={main ?? ""}
                      onChange={(next) => {
                        if (next !== "") {
                          onChange({ mains: withSaid(mains, { [kind]: next }) });
                        }
                      }}
                    />
                  }
                />
              )}
              {byGroup(all).map((instance) => {
                if ("key" in instance) {
                  const { key, name, count } = instance;
                  const { level, of, source } = levelOf(together.equipment, key);
                  return (
                    <LevelRow
                      key={key}
                      id={key}
                      isKind
                      title={name}
                      words={key}
                      fold={{
                        isOpen: isOpen(key),
                        onToggle: () => {
                          folded.toggle(key);
                        },
                      }}
                      description={Plural.count(count, first.kindName.toLowerCase())}
                      isChanged={stored?.[key] !== undefined}
                      said={own[key]}
                      level={level}
                      {...saidBy(source, of, several)}
                      onSay={(next) => {
                        say(key, next);
                      }}
                    />
                  );
                }
                const { ref, problem, canRename } = instance;
                if (instance.group !== undefined && !isOpen(instance.group.key) && ref !== cameFor) {
                  return null;
                }
                const { level, of, source } = levelIn(together, instance);
                const row = (
                  <LevelRow
                    key={ref}
                    id={ref}
                    title={instance.title ?? nameOf(ref)}
                    words={`${ref} ${instance.kindName}`}
                    description={saidToPeople(instance)}
                    problem={problem}
                    isChanged={stored?.[ref] !== undefined}
                    said={own[ref]}
                    level={level}
                    // One that only follows its group says nothing that the row of that does not say.
                    {...(instance.group === undefined || of === "instance" || source?.kind === "preset"
                      ? saidBy(source, of, several)
                      : {})}
                    onSay={(next) => {
                      say(ref, next);
                    }}
                    onRename={
                      canRename && !isPreset
                        ? () => {
                            setRenaming(instance);
                          }
                        : undefined
                    }
                  />
                );
                return instance.group === undefined || isSearched ? (
                  row
                ) : (
                  <div key={ref} className="ps-12 sm:ps-14">
                    {row}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
      {query !== "" && found.length === 0 && <Empty>No results</Empty>}
      {query === "" &&
        strangers.map((name) => (
          <LevelRow
            key={name}
            title={name}
            description="Not available: its plugin is off, or it hasn't been added yet."
            isChanged={stored?.[name] !== undefined}
            said={own[name]}
            level={own[name] ?? "off"}
            onSay={(level) => {
              say(name, level);
            }}
          />
        ))}
      <DialogPresence>
        {renaming === undefined ? undefined : (
          <RenameDialog
            instance={renaming}
            onClose={() => {
              setRenaming(undefined);
            }}
          />
        )}
      </DialogPresence>
    </SettingsSection>
  );
}

function RenameDialog({ instance: { ref }, onClose }: { readonly instance: Instance; readonly onClose: () => void }) {
  const rename = useRenameEquipment();
  return (
    <FormDialog
      title={`Rename ${ref}`}
      description="Settings and threads keep working with the new name. Rules that name it have to be changed by hand."
      action="Rename"
      onClose={onClose}
      onSubmit={(form) => rename.mutateAsync({ ref, name: text(form, "name") })}
    >
      <Field label="Name" name="name" required defaultValue={nameOf(ref)} />
    </FormDialog>
  );
}
