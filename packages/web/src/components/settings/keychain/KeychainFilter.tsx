import { useProjects, useZones } from "@loft/client/queries/lists";
import { IN_NO_ZONE, SECRET_KINDS } from "@loft/client/settings/secrets";
import type { Keeper, SecretFilter } from "@loft/client/settings/secrets";
import type { ProjectId } from "@loft/domain/Project";
import { SecretKind, isBroken } from "@loft/domain/Secret";
import type { Secret } from "@loft/domain/Secret";
import type { ZoneId } from "@loft/domain/Zone";
import { OWN_STORE } from "@loft/domain/Credential";
import { Select } from "@loft/ui/select";
import { ListFilter } from "@loft/ui/settingsLayout";

interface KeychainFilterProps {
  readonly filter: SecretFilter;
  /** All that there are, whatever is shown of them. */
  readonly secrets: ReadonlyArray<Secret>;
  readonly keepers: ReadonlyArray<Keeper>;
  readonly onChange: (change: Partial<SecretFilter>) => void;
}

/** Leaves out what somebody does not look for. */
export function KeychainFilter({ filter, secrets, keepers, onChange }: KeychainFilterProps) {
  const zones = useZones();
  const owners = new Set(secrets.map(({ projectId }) => projectId));
  const having = useProjects().filter(({ id }) => owners.has(id));
  const kinds = new Set(secrets.map(({ kind }) => kind));
  const broken = secrets.filter(({ troubles }) => troubles.some(isBroken)).length;
  const troubled = secrets.filter(({ troubles }) => troubles.length > 0).length;
  return (
    <ListFilter
      label="Search the keychain"
      value={filter.words}
      onChange={(next) => {
        onChange({ words: next });
      }}
    >
      <Select
        aria-label="Kind"
        value={filter.kind}
        options={[
          ["", "All kinds"],
          ...SecretKind.literals.filter((kind) => kinds.has(kind)).map((kind) => [kind, SECRET_KINDS[kind]] as const),
        ]}
        onChange={(kind) => {
          onChange({ kind });
        }}
      />
      {keepers.length > 1 && (
        <Select
          aria-label="Kept in"
          className="max-w-56"
          value={filter.keptIn}
          options={[
            ["", "Kept anywhere"],
            ...keepers.map(({ name, folders }) =>
              folders.length === 0
                ? ([name, name === OWN_STORE ? "Loft" : name] as const)
                : {
                    heading: name,
                    options: [
                      [name, `All of ${name}`] as const,
                      ...folders.map((one) => [one.name, one.title] as const),
                    ],
                  },
            ),
          ]}
          onChange={(keptIn) => {
            onChange({ keptIn });
          }}
        />
      )}
      {zones.length > 1 && (
        <Select<ZoneId | typeof IN_NO_ZONE | "">
          aria-label="Zone"
          className="max-w-56"
          value={filter.zone}
          options={[["", "All zones"], ...zones.map(({ id, name }) => [id, name] as const), [IN_NO_ZONE, "No zone"]]}
          onChange={(zone) => {
            onChange({ zone });
          }}
        />
      )}
      {having.length > 0 && (
        <Select<ProjectId | "">
          aria-label="Project"
          className="max-w-56"
          value={filter.project}
          options={[["", "Any project"], ...having.map(({ id, name }) => [id, name] as const)]}
          onChange={(project) => {
            onChange({ project });
          }}
        />
      )}
      <Select
        aria-label="Use"
        value={filter.use}
        options={[
          ["", "Used or not"],
          ["used", "Used"],
          ["unused", "Not used"],
        ]}
        onChange={(use) => {
          onChange({ use });
        }}
      />
      <Select
        aria-label="State"
        value={filter.state}
        options={[
          ["", "Any state"],
          ["broken", `Not working (${broken})`],
          ["trouble", `Any problem (${troubled})`],
        ]}
        onChange={(state) => {
          onChange({ state });
        }}
      />
    </ListFilter>
  );
}
