import type { EntityScope } from "@loft/domain/EntityScope";
import { orAway } from "@loft/plugin/client/ask";
import type { McpServerName } from "@loft/domain/McpServer";
import type * as Skill from "@loft/domain/Skill";
import { SkillOffer } from "@loft/domain/Skill";
import { ask } from "@loft/plugin/host/ask";
import * as PosixPath from "@loft/utils/PosixPath";
import * as UrlPath from "@loft/utils/UrlPath";
import { skipToken, useQueries, useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { KEYS } from "#/connection/keys.ts";
import type { SentFile } from "#/connection/place.ts";
import { loft } from "#/connection/rpc.ts";
import { upload } from "#/connection/uploading.ts";
import { useChange } from "#/queries/change.ts";
import { textQuery } from "#/queries/files.ts";
import { toldBy } from "#/queries/followChanges.ts";

/** One of a skill that was only found is read from its offer. */
export const skillFileUrl = ({ path, digest }: Skill.SkillFile, offer?: Skill.OfferId): string => {
  const file = UrlPath.make`/api/skill-files/${digest}?name=${PosixPath.name(path)}`;
  return offer === undefined ? file : UrlPath.make`${UrlPath.raw(file)}&offer=${offer}`;
};

export const useSkillFiles = (name: Skill.SkillName, digest: string) =>
  useQuery({
    ...toldBy([...KEYS.skillFiles, name, digest]),
    queryFn: () => ask(loft["skills.files"]({ name })),
    // Those of the version before stay until the new ones are here.
    placeholderData: (before, query) => (query?.queryKey.includes(name) === true ? before : undefined),
  });

/** The texts of files, by digest: `null` for what is not text. None until all are here. Some may be only in an offer. */
export function useSkillTexts(files: ReadonlyArray<Skill.SkillFile>, offer?: Skill.OfferId) {
  const results = useQueries({ queries: files.map((file) => textQuery(skillFileUrl(file, offer), 0, true)) });
  return {
    error: results.find(({ error }) => error !== null)?.error ?? null,
    texts: results.every(({ data }) => data !== undefined)
      ? new Map(files.map(({ digest }, index) => [digest, results[index]?.data ?? null]))
      : undefined,
  };
}

export const useSkillServers = () =>
  useQuery({ ...toldBy(KEYS.skillServers), queryFn: () => ask(loft["skills.servers"]()) }).data ?? NO_SERVERS;

/** What each of these has, as they answer: what was wrong, or nothing yet. The server keeps it for a while too. */
export const useSkillsOfServers = (servers: ReadonlyArray<McpServerName>) =>
  useQueries({
    queries: servers.map((server) => ({
      queryKey: [...KEYS.serverSkills, server],
      queryFn: () => ask(loft["skills.ofServer"]({ server })),
      staleTime: 10_000,
      retry: false,
    })),
  }).map(({ data, error }) => data ?? error ?? undefined);

const NO_SERVERS: ReadonlyArray<never> = [];

export const lookForSkills = (place: Skill.SkillPlace) => orAway(loft["skills.look"]({ place }));

/** Whoever comes back to a repository in this time is not made to wait again. */
const REPOSITORY_FRESH_MILLISECONDS = 60_000;

/** The branches and tags there; nothing is asked while it is not known where. */
export const useRepositoryRefs = (repository: Skill.RepositoryAddress | undefined) =>
  useQuery({
    queryKey: [...KEYS.repositoryRefs, repository],
    queryFn: repository === undefined ? skipToken : () => ask(loft["skills.refs"](repository)),
    staleTime: REPOSITORY_FRESH_MILLISECONDS,
    retry: false,
  });

/** The folders of a branch or a tag, each with how many skills are there; `null` is for the main one. */
export const useRepositoryFolders = (repository: Skill.RepositoryAddress | undefined, ref: string | null) =>
  useQuery({
    queryKey: [...KEYS.repositoryFolders, repository, ref],
    queryFn: repository === undefined ? skipToken : () => ask(loft["skills.folders"]({ ...repository, ref })),
    staleTime: REPOSITORY_FRESH_MILLISECONDS,
    retry: false,
  });

export interface FoundThere {
  readonly found: Skill.SkillOffer;
  readonly place: Skill.SkillPlace;
}

/** The same, with where it was. */
export const foundAt = (place: Skill.SkillPlace) =>
  Effect.map(lookForSkills(place), (found): FoundThere => ({ found, place }));

/**
 * What a source has now, for who chooses of it: looked at anew each time that somebody comes to do that, and not again
 * while they are at it. Of one that has more than can be shown it is what is in `within`, where the ones here are from.
 */
export const useSkillsThere = (source: Skill.SkillPlace, within: string) =>
  useQuery({
    queryKey: [...KEYS.skillsThere, source, within],
    queryFn: () => {
      const found = foundAt(source);
      if (within === "" || source._tag !== "Repository") {
        return ask(found);
      }
      return ask(Effect.catchReason(found, "Rejected", "Invalid", () => foundAt({ ...source, folder: within })));
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });

const decodeOffer = Schema.decodeEffect(Schema.fromJsonString(SkillOffer));

export const uploadSkills = (archive: SentFile) =>
  Effect.flatMap(
    upload({ method: "POST", path: "/api/skill-uploads", body: archive, name: "The archive" }),
    decodeOffer,
  );

/** Adds, updates and removes what was chosen of a place, all or nothing. */
export const useChooseSkills = () =>
  useChange((chosen: Skill.ChooseSkills) => loft["skills.choose"](chosen), {
    reads: [KEYS.skills, KEYS.skillFiles],
  });

export const useWriteSkill = () =>
  useChange((skill: Skill.WriteSkill) => loft["skills.write"](skill), { reads: [KEYS.skills, KEYS.skillFiles] });

export const useEditSkill = (name: Skill.SkillName) =>
  useChange((change: Skill.EditSkill) => loft["skills.edit"]({ name, ...change }), {
    reads: [KEYS.skills, KEYS.skillFiles],
  });

export const useSetSkillScope = (name: Skill.SkillName) =>
  useChange((scope: EntityScope) => loft["skills.setScope"]({ name, scope }), { reads: [KEYS.skills, KEYS.equipment] });

export const useCheckSkill = () =>
  useChange((name: Skill.SkillName) => loft["skills.check"]({ name }), { reads: [KEYS.skills, KEYS.skillFiles] });

export const useRemoveSkill = () =>
  useChange((names: readonly [Skill.SkillName, ...Array<Skill.SkillName>]) => loft["skills.remove"]({ names }), {
    reads: [KEYS.skills, KEYS.skillFiles],
  });
