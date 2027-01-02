import { isForPage } from "@loft/domain/Site";
import { allOf, isKey, OWN_STORE, storeOf } from "@loft/domain/Credential";
import { siteName } from "@loft/domain/siteWords";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Tool from "@loft/engine/Tool";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Catalog } from "../catalog/Catalog.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { NOT_TOLD } from "../credentials/offered.ts";
import type { OfferedCredential } from "../credentials/offered.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { usesOf } from "./credentialWords.ts";

/** The page that an agent means: it may write only the host. */
const urlOf = (site: string): string | undefined => {
  const text = site.trim();
  return URL.parse(/^https?:\/\//i.test(text) ? text : `https://${text}`)?.href;
};

/** So many of each kind that a place of a plugin has are listed with all else, and so many are found at once: it may have thousands. */
const MOST_OF_PLACE = 20;
const MOST_FOUND = 30;

/** Those that are listed one by one, and the places that have too many for that. */
const parted = (all: ReadonlyArray<OfferedCredential>) => {
  const byPlace = Map.groupBy(
    all.filter(({ ref, kind, isGiven }) => !isGiven && !isKey(kind) && storeOf(ref) !== OWN_STORE),
    ({ ref, kind }) => `${allOf(storeOf(ref))}: ${kind}`,
  );
  const large = [...byPlace.values()].flatMap((alike) => {
    const [first] = alike;
    return first !== undefined && alike.length > MOST_OF_PLACE
      ? [{ alike, all: allOf(storeOf(first.ref)), what: first.kind === "login" ? "logins" : "secrets" }]
      : [];
  });
  const left = new Set(large.flatMap(({ alike }) => alike));
  return { listed: all.filter((one) => !left.has(one)), large };
};

/** With which an agent looks what credentials there are for its thread. Neither shows a value. */
export const makeCredentialLists = Effect.fnUntraced(function* (
  threadId: ThreadId,
  offered: Effect.Effect<ReadonlyArray<OfferedCredential>>,
  zone: Effect.Effect<ZoneId>,
) {
  const catalog = yield* Catalog;
  const ceilings = yield* Ceilings;
  const places = yield* CredentialPlaces;

  return [
    Tool.own({
      name: "list_credentials",
      description:
        "List the passwords, tokens and keys this conversation may ask for, and how each kind is used: names, never values. Give one to a command with the `credentials` of `bash`.",
      input: Schema.Struct({}),
      resumable: true,
      readOnly: true,
      run: Effect.fnUntraced(function* (_input, { callId }) {
        if ((yield* ceilings.of({ threadId, callId })) !== undefined) {
          return NOT_TOLD;
        }
        const all = yield* offered;
        const { listed, large } = parted(all);
        const vaults = (yield* places.ofZone(yield* zone)).map(
          ({ name, title, isWritable }) =>
            `${title} is connected as \`${name}\`. ${
              isWritable
                ? `With \`kept_in: "${name}"\`, \`make_credential\` makes a new one there, and \`save_credential\` keeps or copies one there. \`save_credential\` can also replace the password of a login there.`
                : "Loft may only read it, until the person allows more in Connections → Passwords."
            }`,
        );
        return all.length === 0
          ? [
              "There are none for this conversation. Ask for the one you need with `ask_for_credential`.",
              ...vaults,
            ].join("\n")
          : [
              ...listed.map(
                ({ ref, kind, description, isGiven, projectId: whose }) =>
                  `- ${ref} (${kind}${whose === undefined ? "" : ", of this project alone"}${isGiven ? ", given to you here" : ""})${description === "" ? "" : `: ${description}`}`,
              ),
              ...large.map(
                ({ all: every, what, alike }) => `- ${every}: ${alike.length} ${what}. Find one with \`find_login\`.`,
              ),
              ...(vaults.length === 0 ? [] : ["", ...vaults]),
              "",
              usesOf(all.map(({ kind }) => kind)),
            ].join("\n");
      }),
    }),
    Tool.own({
      name: "find_login",
      rareFor: "sign-ins and secrets",
      description:
        "Find logins that this conversation may ask for, by their site or name: names, user names and sites, never a password. By its name also a note or another secret of a vault.",
      input: Schema.Struct({
        site: Schema.optionalKey(
          Schema.NonEmptyString.annotate({
            description: "An address or a host, such as `github.com`, or words of its name",
          }),
        ),
      }),
      resumable: true,
      readOnly: true,
      run: Effect.fnUntraced(function* ({ site }, { callId }) {
        if ((yield* ceilings.of({ threadId, callId })) !== undefined) {
          return NOT_TOLD;
        }
        const url = site === undefined ? undefined : urlOf(site);
        if (site !== undefined && url === undefined && /^https?:/i.test(site.trim())) {
          return yield* Tool.failed(`\`${site}\` is no address of a site. Write it as \`example.com\``);
        }
        const all = yield* offered;
        const logins = all.filter(({ kind }) => kind === "login");
        const secrets = all.filter(({ ref, kind }) => kind === "secret" && storeOf(ref) !== OWN_STORE);
        const environments = yield* catalog.environments;
        const ofSite =
          url === undefined ? [] : logins.filter(({ sites = [] }) => isForPage(sites, { _tag: "Web", url }));
        const words = SearchWords.of(site ?? "");
        const isByWords = site !== undefined && ofSite.length === 0;
        const found = isByWords
          ? [...logins, ...secrets].filter(({ ref, description, username = "", sites = [] }) =>
              SearchWords.areIn(
                [ref, description, username, ...sites.map((one) => siteName(one, environments))].join("\n"),
                words,
              ),
            )
          : site === undefined
            ? logins
            : ofSite;
        const lines = yield* Effect.forEach(
          found.slice(0, MOST_FOUND),
          Effect.fnUntraced(function* ({ ref, kind, sites = [], hasCode, passkeyAt, description, username: known }) {
            if (kind !== "login") {
              return `- ${ref} · a secret · ${description}`;
            }
            const value =
              known === undefined ? Option.getOrUndefined(yield* Effect.option(places.current(ref))) : undefined;
            const username = value?._tag === "Login" ? value.username : known;
            return [
              `- ${ref}`,
              username === undefined ? "it cannot be opened now" : `user name \`${username}\``,
              sites.length === 0 ? "for no site" : `for ${sites.map((one) => siteName(one, environments)).join(", ")}`,
              ...(hasCode === true ? ["with a code"] : []),
              ...(passkeyAt === undefined ? [] : ["with a passkey"]),
              ...(description === "" ? [] : [description]),
            ].join(" · ");
          }),
        );
        return lines.length === 0
          ? `There is none${site === undefined ? "" : ` for ${site}`} here. Ask for the one you need with \`ask_for_credential\`.`
          : [
              ...(isByWords && url !== undefined ? [`None is for the site ${site}. With these words there are:`] : []),
              ...lines,
              ...(found.length > lines.length
                ? [`And ${found.length - lines.length} more: say the site, or more words.`]
                : []),
              "",
              usesOf(found.map(({ kind }) => kind)),
            ].join("\n");
      }),
    }),
  ];
});
