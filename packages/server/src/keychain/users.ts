import { query } from "@loft/database/statements";
import { ask } from "@loft/database/Store";
import { allOf, CredentialRef, storeOf } from "@loft/domain/Credential";
import type { Credential } from "@loft/domain/Credential";
import { describeThing, WORDS } from "@loft/domain/accessWords";
import type { Line } from "@loft/domain/Permission";
import { NOT_SIGNED } from "@loft/domain/CommitSettings";
import type { Holding } from "@loft/domain/Policy";
import type { ProjectId } from "@loft/domain/Project";
import { byId, insideOf, lineTo } from "@loft/domain/projectTree";
import type { SecretUser } from "@loft/domain/Secret";
import type { SettingsPlace } from "@loft/domain/SettingsPlace";
import type { Settings } from "@loft/domain/Settings";
import type { ZoneId } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { StorageStore } from "../blobs/StorageStore.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { Projects } from "../projects/Projects.ts";
import { McpRegistry } from "../mcp/McpRegistry.ts";
import { refusalOf } from "../mcp/problem.ts";
import { Plugins } from "../plugins/Plugins.ts";
import { Harnesses } from "../providers/Harnesses.ts";
import { Providers } from "../providers/Providers.ts";
import { Skills } from "../skills/Skills.ts";

/** What uses a credential or speaks of it, with what follows from that for the credential. */
export interface CredentialUserHere extends SecretUser {
  /**
   * - `server`: the server uses it for itself, whatever zones it is in.
   * - `threads`: it is used for threads, which have to be in its zones.
   * - `told`: agents are told of it, so they may ask for it.
   * - `policy`: a policy decides about it, which is no use.
   */
  readonly way: "server" | "threads" | "told" | "policy";
  /** The zones that this is for; none if they are those of the credential. */
  readonly zones: Zones | null;
}

const decodeWithLogin = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, login: CredentialRef })),
);
/** Whether a text names a credential, and not another one whose name begins the same. */
export const isNamedIn = (text: string, ref: CredentialRef): boolean => {
  let from = text.indexOf(ref);
  while (from !== -1) {
    if (!/^(?:[\w~-]|\.\w)/.test(text.slice(from + ref.length))) {
      return true;
    }
    from = text.indexOf(ref, from + 1);
  }
  return false;
};

/** What a policy says of a credential; nothing if it speaks of something else, or of all there is. */
const aboutOf = ({ thing, word }: Line, ref: CredentialRef): string | undefined => {
  const isOfIt =
    thing._tag === "Credential"
      ? thing.ref === ref || thing.ref === allOf(storeOf(ref))
      : thing._tag === "Own" && thing.what.startsWith("credentials.") && thing.target === ref;
  return isOfIt ? `${WORDS[word]}: ${describeThing(thing)}` : undefined;
};

const user = (
  ref: CredentialRef | null,
  kind: string,
  name: string,
  place: SettingsPlace,
  more: Partial<CredentialUserHere> = {},
): ReadonlyArray<readonly [CredentialRef, CredentialUserHere]> =>
  ref === null
    ? []
    : [[ref, { kind, name, place, needsIt: true, holdsIt: true, problem: null, way: "server", zones: null, ...more }]];

const speaker = (way: "told" | "policy", kind: string, name: string, place: SettingsPlace): CredentialUserHere => ({
  kind,
  name,
  place,
  needsIt: false,
  holdsIt: false,
  problem: null,
  way,
  zones: null,
});

/** A text of a person that names credentials, with where it holds. */
interface Told {
  readonly holds?: ReadonlyArray<Holding> | undefined;
  readonly text: string;
  readonly as: CredentialUserHere;
  readonly zoneId?: ZoneId | undefined;
  readonly projectId?: ProjectId | undefined;
}

interface Saying {
  readonly holds?: ReadonlyArray<Holding>;
  readonly name: string;
  readonly settings: Settings;
  readonly place: SettingsPlace;
  /** The only zone that it holds in. */
  readonly zoneId?: ZoneId;
  /** The only project that it holds in, with those inside. */
  readonly projectId?: ProjectId;
}

/** Finds what uses credentials, everywhere a person can choose one or name one. */
export const makeUsers = Effect.fn("makeUsers")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const storages = yield* StorageStore;
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  const plugins = yield* Plugins;
  const providers = yield* Providers;
  const harnesses = yield* Harnesses;
  const registry = yield* McpRegistry;
  const skills = yield* Skills;

  const templates = sql`
    SELECT id::text, name, spec->>'login' AS login FROM machine_templates WHERE spec->>'login' IS NOT NULL
  `.pipe(Effect.flatMap(decodeWithLogin), query);
  /** They may be made anew from their archives. */
  const made = sql`
    SELECT e.id::text, e.name, m.spec->>'login' AS login
    FROM machines m JOIN environments e ON e.id = m.environment_id
    WHERE m.spec->>'login' IS NOT NULL AND m.state <> 'deleted'
  `.pipe(Effect.flatMap(decodeWithLogin), query);

  /** Those that name a credential themselves, each with its name. */
  const choosing = Effect.gen(function* () {
    const { updates } = yield* catalog.settings;
    return [
      ...(yield* catalog.credentialUsers).flatMap(({ id, name, ref, zones }) =>
        user(ref, "Environment", name, { page: "environments", row: id }, { zones }),
      ),
      ...(yield* registry.credentialUsers).flatMap(({ name, title, ref, zones, needed, isSignIn }) =>
        user(
          ref,
          "MCP server",
          title,
          { page: "mcp", row: name },
          {
            zones,
            problem: needed === null ? null : refusalOf(needed),
            // One is made by signing in, and so made anew.
            holdsIt: !isSignIn,
          },
        ),
      ),
      ...(yield* providers.list).flatMap(({ name, credential }) =>
        user(credential, "Model provider", name, { page: "apis", row: name }),
      ),
      ...(yield* harnesses.list).flatMap(({ name, repository }) =>
        user(repository?.credential ?? null, "Model provider", name, { page: "apis", row: name }),
      ),
      ...(yield* ask(storages.all)).flatMap(({ id, name, place }) =>
        place._tag === "Plugin" ? user(place.credential, "Storage", name, { page: "files", row: id }) : [],
      ),
      ...user(updates?.credential ?? null, "Updates of", "Loft", { page: "updates", row: null }),
      ...(yield* templates).flatMap(({ id, name, login }) =>
        user(login, "Template", name, { page: "templates", row: id }),
      ),
      ...(yield* made).flatMap(({ id, name, login }) =>
        user(login, "Sandbox image", name, { page: "environments", row: id }),
      ),
      ...(yield* skills.credentialUsers).flatMap(({ name, ref }) =>
        user(ref, "Skill", name, { page: "skills", row: name }),
      ),
      ...(yield* plugins.credentialUsers).flatMap(
        ({ plugin, credential, kindName, name, page = plugin, row, zones, problem }) =>
          user(
            credential,
            kindName,
            name,
            { page, row },
            { way: zones === null ? "threads" : "server", zones, problem },
          ),
      ),
    ];
  });

  /** All that settings say, by the place that says it. */
  const said = Effect.gen(function* () {
    const all: ReadonlyArray<Saying> = [
      {
        name: "General",
        settings: yield* catalog.settings,
        place: { page: "general", row: null },
      },
      ...(yield* catalog.presets).map(({ id, name, settings, holds }) => ({
        name,
        settings,
        holds,
        place: { page: "presets", row: id } as const,
      })),
      ...(yield* catalog.zones).map(({ id, name, settings }) => ({
        name,
        settings,
        place: { page: "zones", row: id } as const,
        zoneId: id,
      })),
      ...(yield* projects.list).map(({ id, name, settings, zoneId }) => ({
        name,
        settings,
        place: { page: "projects", row: id } as const,
        zoneId,
        projectId: id,
      })),
    ];
    return all;
  });

  /** What agents are told that may name one. */
  const told = Effect.gen(function* () {
    const all: ReadonlyArray<Told> = [
      ...(yield* plugins.prompts).map(({ plugin, kindName, name, page = plugin, row, text, projectId }) => ({
        text,
        projectId,
        as: speaker("told", kindName, name, { page, row }),
      })),
      ...(yield* said).map(({ name, settings, place, zoneId, projectId, holds }) => ({
        holds,
        text: settings.instructions ?? "",
        zoneId,
        projectId,
        as: speaker("told", "Instructions", name, place),
      })),
    ];
    return all;
  });
  /** What signs the commits of agents, by the place whose settings say so. */
  const signing = Effect.map(said, (all) =>
    all.flatMap(({ name, settings, place, projectId }) => {
      const key = settings.commits?.key;
      return key === undefined || key === NOT_SIGNED
        ? []
        : [{ ref: key, projectId, as: { ...speaker("told", "Commits of", name, place), needsIt: true } }];
    }),
  );

  /** Asks everything once, and answers for any credential then. */
  const asked = Effect.gen(function* () {
    const chosen = Map.groupBy(yield* choosing, ([ref]) => ref);
    const texts = yield* told;
    const policies = yield* catalog.policies;
    const known = byId(yield* projects.list);
    return ({
      ref,
      zones,
      projectId: own,
    }: Pick<Credential, "ref" | "zones" | "projectId">): ReadonlyArray<CredentialUserHere> => {
      const home = own === undefined ? undefined : known.get(own);
      /** Those that have it, and those above, whose words hold for them too. */
      const concerned = new Set(
        [...lineTo(known, own ?? null), ...insideOf([...known.values()], own)].map(({ id }) => id),
      );
      const isInZone = (zoneId: ZoneId) => (own === undefined ? isIn(zones, zoneId) : home?.zoneId === zoneId);
      const isInProject = (id: ProjectId) => {
        const zoneId = known.get(id)?.zoneId;
        return own === undefined ? zoneId === undefined || isIn(zones, zoneId) : concerned.has(id);
      };
      /** What holds everywhere is for each. */
      const reaches = (holding: Holding): boolean =>
        holding._tag === "Zone"
          ? isInZone(holding.zoneId)
          : holding._tag === "Project"
            ? isInProject(holding.projectId)
            : true;
      return [
        ...(chosen.get(ref) ?? []).map(([, one]) => one),
        ...texts.flatMap(({ text, zoneId, projectId, as, holds }) => {
          const isHeard =
            holds?.some(reaches) ??
            (zoneId === undefined || (projectId === undefined ? isInZone(zoneId) : isInProject(projectId)));
          return isHeard && isNamedIn(text, ref) ? [as] : [];
        }),
        ...policies
          .filter(({ holds }) => holds.some(reaches))
          .flatMap(({ id, name, lines }) =>
            lines.flatMap((line) => {
              const about = aboutOf(line, ref);
              return about === undefined
                ? []
                : [speaker("policy", "Policy", `${name}: ${about}`, { page: "permissions", row: id })];
            }),
          ),
      ];
    };
  });
  return { asked, choosing, told, signing };
});
