import { askedAnew } from "@loft/database/Moment";
import { fillingAt } from "@loft/domain/siteWords";
import { CredentialRef, credentialRefOf, OWN_STORE, storeOf } from "@loft/domain/Credential";
import type { Passkey } from "@loft/domain/Passkey";
import type { ProjectId } from "@loft/domain/Project";
import { isForPage, WebSite } from "@loft/domain/Site";
import type { PagePlace, Site } from "@loft/domain/Site";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import type { LoginToFill, PasswordCall, Passwords } from "@loft/plugin/server/Passwords";
import * as FreeName from "@loft/utils/FreeName";
import * as Slug from "@loft/utils/Slug";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import { Access } from "../access/Access.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { makePassword, USUAL_LENGTH } from "../credentials/newPassword.ts";
import { Projects } from "../projects/Projects.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import type { AnyCredential } from "../credentials/CredentialPlaces.ts";
import { makeWhenOpen } from "../access/whenOpen.ts";
import { makeOffered, makeOfProject, NOT_TOLD } from "../credentials/offered.ts";
import { Ceilings } from "../threads/Ceilings.ts";

const SHORTEST = 8;
const lengthFor = (longest: number | null) =>
  longest !== null && longest < SHORTEST
    ? Tool.failed(`The site takes no more than ${longest} characters, which is no password.`)
    : Effect.succeed(Math.min(longest ?? USUAL_LENGTH, USUAL_LENGTH));
/** For how long a new password may take to get to its site. */
const CHANGING = Duration.toMillis(Duration.hours(1));

/** `harbour` for `www.harbour.example`, and the port for one of an environment. */
const nameFor = (page: PagePlace, site: string): string => {
  const host = page._tag === "Web" ? new URL(page.url).hostname : site;
  const parts = host.replace(/^(?:www|accounts?|auth|login|signup|app)\./, "").split(".");
  return Slug.of(parts.length > 1 ? parts.slice(0, -1).join("-") : host) || "login";
};
const siteOf = (page: PagePlace, site: string): Site =>
  page._tag === "Port" ? page : { _tag: "Web", address: WebSite.make(site) };

const placeOf = ({ threadId }: PasswordCall, ref: CredentialRef, site: string) => `${threadId} ${ref} ${site}`;

/** Logins for plugins that fill them in. */
export const makePluginPasswords = Effect.fn("makePluginPasswords")(function* () {
  const access = yield* Access;
  const catalog = yield* Catalog;
  const ceilings = yield* Ceilings;
  const credentials = yield* Credentials;
  const places = yield* CredentialPlaces;
  const projects = yield* Projects;
  const uses = yield* CredentialUses;
  const whenOpen = yield* makeWhenOpen();
  const offered = yield* makeOffered();
  const ofProjects = yield* makeOfProject();
  /** What was allowed in a thread: a form goes on over several pages, and each is filled in by a call of its own. */
  const agreed = new Set<string>();
  /** Those that were made to get a passkey. After a restart, whoever makes one gets the same again. */
  const forPasskey = new Set<CredentialRef>();
  /** What the sites of new passwords still have. In memory alone: the keychain has it for longer. */
  const changing = new Map<CredentialRef, { readonly before: Redacted.Redacted; readonly at: number }>();
  const beforeOf = (ref: CredentialRef) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const one = changing.get(ref);
      return one !== undefined && now - one.at < CHANGING ? one.before : undefined;
    });

  const loginsFor = ({ threadId, projectId }: PasswordCall) =>
    Effect.map(offered(threadId, projectId), (all) => all.filter(({ kind }) => kind === "login"));

  const shownFor = (logins: ReadonlyArray<AnyCredential>, page: PagePlace) =>
    Effect.forEach(
      logins.filter(({ sites = [] }) => isForPage(sites, page)),
      ({ ref, username, hasCode = false, passkeyAt }) => {
        const known = { ref, hasCode, hasPasskey: passkeyAt !== undefined || forPasskey.has(ref) };
        return username === undefined
          ? Effect.map(Effect.option(opened(undefined, ref)), (one) => ({
              ...known,
              username: Option.getOrUndefined(one)?.username,
            }))
          : Effect.succeed({ ...known, username });
      },
    );
  /** When each was filled in on the page's site for the last time. */
  const lastUsedAt = Effect.fnUntraced(function* (page: PagePlace) {
    const site = fillingAt(page, yield* catalog.environments)?.site;
    const all = yield* uses.all;
    return (ref: CredentialRef) => all.get(ref)?.find(({ by, at }) => by === "page" && at === site)?.last ?? 0;
  });
  /** Those that the project has, and none that is only for a conversation. */
  const ofProject = Effect.fnUntraced(function* (id: ProjectId) {
    const isHad = yield* Effect.orElseSucceed(ofProjects(id), () => () => false);
    return (yield* places.all).filter((one) => one.kind === "login" && isHad(one));
  });

  /** One for the page, and what it would be used for there. */
  const fitting = Effect.fnUntraced(function* (call: PasswordCall, ref: CredentialRef, page: PagePlace) {
    const login = (yield* loginsFor(call)).find((one) => one.ref === ref);
    if (login === undefined) {
      return yield* Tool.failed(`There is no login "${ref}" here. \`find_login\` names those there are.`);
    }
    const use = isForPage(login.sites ?? [], page) ? fillingAt(page, yield* catalog.environments) : undefined;
    return use === undefined
      ? yield* Tool.failed(
          `${ref} is not for this page, and is filled in only on its own sites. The person can add one in the keychain.`,
        )
      : { login, use };
  });
  /** The same once the person has answered: they may have changed meanwhile what it is for, or taken it back. */
  const stillFitting = (...of: Parameters<typeof fitting>) => askedAnew(fitting(...of));
  const keeping = (ref: CredentialRef) => (passkey: Passkey) =>
    Effect.catchTag(places.keepPasskey(ref, passkey), "PlaceClosed", Tool.toFailure);
  /** For an agent the person is asked to unlock it first, if it is locked. */
  const opened = Effect.fnUntraced(function* (call: PasswordCall | undefined, ref: CredentialRef) {
    const value = yield* call === undefined
      ? Effect.catchTag(places.current(ref), ["NotFound", "StoreUnavailable", "NoToken", "PlaceClosed"], Tool.toFailure)
      : whenOpen(call, ref, places.current(ref));
    if (value._tag !== "Login") {
      return yield* Tool.failed(`${ref} is no login any more.`);
    }
    return {
      username: value.username,
      password: value.password,
      before: yield* beforeOf(ref),
      passkey: yield* Effect.catchTag(places.passkey(ref), ["StoreUnavailable", "PlaceClosed"], Tool.toFailure),
      keepPasskey: keeping(ref),
      codeNow: places.codeNow(ref).pipe(
        Effect.map((now) => now?.code),
        Effect.catchTag(["StoreUnavailable", "PlaceClosed"], Tool.toFailure),
      ),
    } satisfies LoginToFill;
  });

  return {
    forPage: Effect.fn("Passwords.forPage")(function* (call, page) {
      if ((yield* ceilings.of(call)) !== undefined) {
        return yield* Tool.failed(NOT_TOLD);
      }
      return yield* shownFor(yield* loginsFor(call), page);
    }),
    ofPerson: {
      forPage: Effect.fn("Passwords.ofPerson.forPage")(function* (id, page) {
        const usedAt = yield* lastUsedAt(page);
        const logins = yield* shownFor(yield* ofProject(id), page);
        return logins.toSorted((one, other) => usedAt(other.ref) - usedAt(one.ref));
      }),
      open: Effect.fn("Passwords.ofPerson.open")(function* (id, { ref, page }) {
        const site = fillingAt(page, yield* catalog.environments)?.site;
        if (
          site === undefined ||
          !(yield* ofProject(id)).some((one) => one.ref === ref && isForPage(one.sites ?? [], page))
        ) {
          return yield* Tool.failed(`${ref} is not for this page.`);
        }
        const login = yield* opened(undefined, ref);
        yield* uses.record(ref, { by: "page", at: site });
        return login;
      }),
    },
    make: Effect.fn("Passwords.make")(function* (call, { page, why, username, isPasskey, longest, action, tool }) {
      const site = fillingAt(page, yield* catalog.environments)?.site;
      const { zoneId } = (yield* Effect.orDie(projects.equipped(call.projectId))).own;
      if (site === undefined) {
        return yield* Tool.failed("This page has no address that a login can be for.");
      }
      const length = yield* lengthFor(longest);
      // One of a try that came to nothing, or that a restart has cut: the site may know its password by now.
      const before = yield* Effect.findFirst(
        (yield* loginsFor(call)).filter(({ sites = [] }) => isForPage(sites, page)),
        ({ ref }) =>
          Effect.gen(function* () {
            const value = yield* Effect.option(places.current(ref));
            return (
              value._tag === "Some" &&
              value.value._tag === "Login" &&
              value.value.username === username &&
              (Redacted.value(value.value.password) === "") === isPasskey &&
              Redacted.value(value.value.password).length <= (longest ?? Infinity) &&
              !(yield* uses.all).has(ref)
            );
          }),
      );
      // Where the zone has another place that may be written to, it goes there, unless the person says otherwise.
      const writable = yield* places.writable(zoneId);
      const taken = new Set((yield* places.all).map((one): string => one.ref));
      const choices = [...writable.map(({ name }) => name), OWN_STORE].map((store) =>
        CredentialRef.make(FreeName.among(taken, `${store}/${nameFor(page, site)}`)),
      );
      const [first = credentialRefOf(nameFor(page, site))] = choices;
      const wanted = Option.isSome(before) ? before.value.ref : first;
      const leave = yield* access.checkAll(call, [
        {
          kind: action.kind,
          target: site,
          detail: why,
          of: { tool, category: "dangerous" },
          signUp: {
            username,
            length,
            ...(isPasskey ? { isPasskey } : {}),
            keptAs: wanted,
            ...(Option.isSome(before) || choices.length < 2 ? {} : { choices }),
          },
        },
      ]);
      const ref = Option.isNone(before) ? (choices.find((one) => one === leave.keptAs) ?? wanted) : wanted;
      if (Option.isNone(before)) {
        const password = isPasskey ? Redacted.make("") : yield* makePassword({ length });
        const sites = [siteOf(page, site)];
        const place = writable.find(({ name }) => name === storeOf(ref));
        yield* place === undefined
          ? Effect.catchTag(
              credentials.create(
                { ref, description: "", zones: onlyIn(zoneId), login: { sites } },
                { _tag: "Login", username, password },
              ),
              ["NotFound", "Rejected"],
              Tool.toFailure,
            )
          : whenOpen(call, ref, place.writing.add({ kind: "login", ref, title: site, username, password, sites }));
      }
      if (isPasskey) {
        forPasskey.add(ref);
      }
      agreed.add(placeOf(call, ref, site));
      return ref;
    }),
    change: Effect.fn("Passwords.change")(function* (call, { ref, page, why, longest, action, tool, isBack }) {
      const { use } = yield* fitting(call, ref, page);
      const { zoneId } = (yield* Effect.orDie(projects.equipped(call.projectId))).own;
      const place = (yield* places.writable(zoneId)).find(({ name }) => name === storeOf(ref));
      if (place === undefined && storeOf(ref) !== OWN_STORE) {
        return yield* Tool.failed(`Loft may only read ${ref}. The person can allow more in Connections → Passwords.`);
      }
      if ((yield* access.evaluate(call, { _tag: "Key", ref, use })).word === "never") {
        return yield* Tool.failed(`The person's settings do not allow ${ref} to be used on pages. Go on without it.`);
      }
      const write = Effect.fnUntraced(
        function* (username: string, password: Redacted.Redacted) {
          if (place !== undefined) {
            return yield* place.writing.change(ref, password);
          }
          const { description = "", zones = NO_ZONE } = (yield* places.all).find((one) => one.ref === ref) ?? {};
          yield* credentials.write({ ref, description, zones }, { _tag: "Login", username, password });
        },
        Effect.catchTag(["NotFound", "PlaceClosed"], Tool.toFailure),
      );
      if (isBack) {
        const { username, before } = yield* opened(call, ref);
        if (before === undefined) {
          return yield* Tool.failed(
            `${ref} got no new password within the last hour. The person finds the one before in the keychain, for 30 days.`,
          );
        }
        yield* write(username, before);
        changing.delete(ref);
        return;
      }
      const length = yield* lengthFor(longest);
      yield* access.checkAll(call, [
        {
          kind: action.kind,
          target: `${ref} at ${use.site}`,
          detail: why,
          of: { tool, category: "dangerous" },
        },
      ]);
      const { username, password } = yield* opened(call, ref);
      yield* stillFitting(call, ref, page);
      yield* write(username, yield* makePassword({ length }));
      changing.set(ref, { before: password, at: yield* Clock.currentTimeMillis });
      agreed.add(placeOf(call, ref, use.site));
    }),
    take: Effect.fn("Passwords.take")(function* (call, { ref, page, at, why }) {
      const { use } = yield* fitting(call, ref, page);
      const meant = placeOf(call, ref, use.site);
      const leave = yield* access.checkKeyUse(call, {
        ref,
        use,
        at,
        command: why,
        isAgreed: agreed.has(meant),
      });
      if (!leave.isAllowed) {
        return yield* Tool.failed(leave.why);
      }
      const login = yield* opened(call, ref);
      yield* stillFitting(call, ref, page);
      agreed.add(meant);
      return login;
    }),
  } satisfies Passwords["Service"];
});
