import type { CallId } from "@loft/domain/CallId";
import { addressOf, OtherService, pageAt } from "@loft/domain/Connection";
import type { Service, SignInMethod } from "@loft/domain/Connection";
import { credentialRefOf, OWN_STORE, plainRef, refInProject } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { isHidden } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import { CALLBACKS, cameBackWith } from "@loft/domain/wayBack";
import { eitherOf, NO_ZONE, onlyIn, zonesSaid } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { Connections } from "../credentials/Connections.ts";
import type { SignedIn } from "../credentials/Connections.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { NOT_TOLD } from "../credentials/offered.ts";
import type { OfferedCredential } from "../credentials/offered.ts";
import { Projects } from "../projects/Projects.ts";
import { Site } from "../site/Site.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import {
  conversationOf,
  factsOf,
  keptFor,
  KIND,
  makeProjectMeant,
  nameFrom,
  newIdFor,
  whoseSaid,
} from "./addedCredential.ts";
import type { KeptFor } from "./addedCredential.ts";
import { usesOf } from "./credentialWords.ts";
import { makePutting } from "./puttingCredential.ts";
import { sitesFrom, sitesSaid } from "./sitesGiven.ts";

const WAYS: Readonly<Record<SignInMethod["_tag"], string>> = {
  OAuth: "an app",
  Token: "a token",
  Login: "a user name with a token",
};

const { name, authorize, token, scopes, pkce, secretIn, who } = OtherService.fields;
/** A service that Loft does not know, as an agent describes it. */
const Other = Schema.Struct({
  name,
  authorize,
  token,
  scopes,
  pkce: Schema.optionalKey(pkce.annotate({ description: "`true` without it" })),
  secret_in: Schema.optionalKey(secretIn.annotate({ description: "`post` without it" })),
  who: Schema.optionalKey(who.annotate({ description: "Where it says who is signed in, and in which field" })),
});

interface OfApp {
  readonly service?: string;
  readonly address?: string;
  readonly other?: typeof Other.Type;
}

/** Where to sign in to it, or what is wrong with the address that an agent gave. */
const addressFor = (service: Service, method: SignInMethod, given: string | undefined) => {
  const usual = (method._tag === "OAuth" ? method.address : null) ?? service.address;
  const address = given === undefined ? usual : addressOf(given);
  return address === undefined
    ? Tool.failed(`\`${given}\` is no address of a service. Write it as \`${service.address}\``)
    : Effect.succeed(address);
};

/** With which an agent sets up a connection: what there is to sign in to, what that takes, and the way there and back. */
export const makeConnectingTools = Effect.fnUntraced(function* (
  { id: threadId, projectId }: Pick<Thread.Thread, "id" | "projectId">,
  offered: Effect.Effect<ReadonlyArray<OfferedCredential>>,
  find: (name: string) => Effect.Effect<OfferedCredential, Tool.ToolFailure>,
) {
  const access = yield* Access;
  const catalog = yield* Catalog;
  const ceilings = yield* Ceilings;
  const connections = yield* Connections;
  const credentials = yield* Credentials;
  const digest = yield* Digest.Digest;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const { home } = yield* Site;
  const meant = yield* makeProjectMeant(projectId);
  const put = yield* makePutting({ id: threadId, projectId }, find);

  const newIdOf = (callId: CallId) => Effect.provideService(newIdFor(threadId, callId), Digest.Digest, digest);

  const zone = Effect.map(Effect.orDie(projects.get(projectId)), ({ zoneId }) => zoneId);
  const zoneNames = (zones: Zones) => Effect.map(catalog.zones, (all) => zonesSaid(zones, all));

  const serviceNamed = Effect.fnUntraced(function* (wanted: string) {
    const { services } = yield* connections.known;
    return (
      services.find(({ id, name: called }) => id === wanted || called.toLowerCase() === wanted.toLowerCase()) ??
      (yield* Tool.failed(
        `There is no service "${wanted}". \`list_services\` names those there are; an app of another one is saved with \`other\`.`,
      ))
    );
  });
  /** Where an app is, and what makes it known there if it is not yet. */
  const placeOfApp = Effect.fnUntraced(function* ({ service: wanted, address, other }: OfApp) {
    if (other !== undefined) {
      const { pkce: takesPkce = true, secret_in: sentIn = "post", who: says = null, ...more } = other;
      const described = { ...more, pkce: takesPkce, secretIn: sentIn, who: says };
      return {
        at: new URL(other.authorize).origin,
        service: other.name,
        place: Effect.catchTag(
          Effect.map(connections.saveService(described), (saved) => ({ service: saved.id, address: saved.address })),
          "Rejected",
          (error) => Tool.toFailure(error),
        ),
      };
    }
    if (wanted === undefined) {
      return yield* Tool.failed("Say of which `service` the app is.");
    }
    const service = yield* serviceNamed(wanted);
    const method = service.methods.find(({ _tag }) => _tag === "OAuth");
    if (method === undefined) {
      return yield* Tool.failed(`${service.name} is not signed in to with an app.`);
    }
    const at = yield* addressFor(service, method, address);
    return { at, service: service.name, place: Effect.succeed({ service: service.id, address: at }) };
  });

  const waysOf = ({ address, methods }: Service) =>
    methods.map((method) =>
      [
        `- With ${WAYS[method._tag]}.`,
        ...(method.hint === "" ? [] : [method.hint]),
        ...(method.page === null ? [] : [`Made at ${pageAt(address, method.page)}.`]),
        ...(method._tag === "OAuth"
          ? [
              `Address to come back to: ${home}${CALLBACKS.service}. If the service refuses that, take \`http://localhost${CALLBACKS.service}\` or any with https, where nothing has to be, and save it as \`callback\`.`,
              `Scopes: ${method.scopes.length === 0 ? "none" : method.scopes.join(", ")}.`,
              method.needsSecret ? "It needs the client secret too." : "It needs a client secret only if it has one.",
            ]
          : []),
        ...(method._tag === "Login" ? [`The user name is: ${method.username}.`] : []),
      ].join(" "),
    );

  /** What there is to be kept, as the person is asked about it. */
  const ask = (callId: CallId, target: string, facts: Readonly<Record<string, string | null>>, usual?: "allow") =>
    access.check({ threadId, callId }, { kind: KIND, target, detail: factsOf(facts), usual });

  /** Keeps it in no zone, where no agent gets it, until the person has agreed: many services show a secret only once. */
  const keptOnceAgreed = Effect.fnUntraced(function* (
    { callId, resumes }: Pick<Tool.ToolCall, "callId" | "resumes">,
    make: (newId: string) => Effect.Effect<CredentialRef, Tool.ToolFailure>,
    facts: Readonly<Record<string, string | null>>,
    whose?: KeptFor,
  ) {
    const { zoneId } = yield* Effect.orDie(projects.get(projectId));
    const project = yield* meant();
    const newId = yield* newIdOf(callId);
    const ref = (yield* credentials.madeAs(newId)) ?? (yield* make(newId));
    const account = (yield* connections.get(ref))?.login ?? null;
    const where = whoseSaid(whose, project) ?? { Zone: yield* zoneNames(onlyIn(zoneId)) };
    yield* ask(callId, plainRef(ref), { ...facts, Account: account, ...where }).pipe(
      Effect.onExit((exit) =>
        Exit.isSuccess(exit) || (Exit.hasInterrupts(exit) && resumes()) ? Effect.void : credentials.remove(ref),
      ),
    );
    const kept = (yield* credentials.list).find((one) => one.ref === ref);
    if (kept === undefined) {
      return yield* Tool.failed("The person has removed it meanwhile.");
    }
    yield* whose === "project"
      ? credentials.keepFor(ref, { projectId: project.id })
      : whose === "conversation"
        ? credentials.keepFor(ref, {
            threadId: conversationOf(yield* Effect.orDie(threads.workFrom(threadId)), threadId),
          })
        : Effect.catchTag(
            credentials.write(
              { ref, description: kept.description, zones: eitherOf(kept.zones, onlyIn(zoneId)) },
              undefined,
            ),
            "NotFound",
            Tool.toFailure,
          );
    return `It is kept as \`${ref}\`. Name it in the \`credentials\` of \`bash\`.\n\n${usesOf([kept.kind])}`;
  });

  return [
    Tool.own({
      name: "list_services",
      rareFor: "sign-ins and secrets",
      description:
        "What Loft can sign in to, such as GitHub. With `service`: how, where an app or a token for it is made, the address to come back to, scopes, and which apps and accounts there are. Never values.",
      input: Schema.Struct({ service: Schema.optionalKey(Schema.NonEmptyString) }),
      resumable: true,
      readOnly: true,
      run: Effect.fnUntraced(function* ({ service: wanted }, { callId }) {
        const { services, apps, connections: accounts } = yield* connections.known;
        if (wanted === undefined) {
          return [
            ...services.map(
              ({ name: called, address, methods }) =>
                `- ${called}, ${address}: with ${methods.map(({ _tag }) => WAYS[_tag]).join(", or ")}`,
            ),
            "",
            "Any other with OAuth: describe it as `other` in `save_credential`.",
          ].join("\n");
        }
        const service = yield* serviceNamed(wanted);
        const mine = <A extends Pick<SignedIn, "service">>(all: ReadonlyArray<A>) =>
          all.filter((one) => one.service === service.id);
        const isForOutside = (yield* ceilings.of({ threadId, callId })) !== undefined;
        const refs = new Set((yield* offered).map(({ ref }) => ref));
        return [
          `${service.name}, ${service.address}${service.isElsewhere ? ", or a server at another address" : ""}`,
          ...waysOf(service),
          "",
          ...(isForOutside
            ? [NOT_TOLD]
            : [
                ...mine(apps).map(
                  ({ name: called, address, callback }) =>
                    `- App “${called}” at ${address}${callback === null ? "" : `, comes back to ${callback}`}`,
                ),
                ...mine(accounts)
                  .filter(({ ref }) => refs.has(ref))
                  .map(({ ref, login }) => `- Account \`${ref}\`${login === null ? "" : `, ${login}`}`),
              ]),
        ].join("\n");
      }),
    }),
    Tool.own({
      name: "save_credential",
      rareFor: "sign-ins and secrets",
      description:
        "Keep a token, a login, or an app that you made at a service for `sign_in`. Do it in `codemode`: take the secret from the tool that shows it and pass it on, without returning or printing it, so it stays out of this conversation. It is hidden in the script from then on. With `from` it copies a credential to another place, such as from Loft to Bitwarden, and nobody sees the value. With `replaces` it gives a login that is there another password.",
      input: Schema.Struct({
        service: Schema.optionalKey(
          Schema.NonEmptyString.annotate({ description: "Of `list_services`; without it, any other secret" }),
        ),
        address: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Of a server of one's own" })),
        other: Schema.optionalKey(Other.annotate({ description: "In place of `service`, for an app of another one" })),
        client_id: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Of an app" })),
        callback: Schema.optionalKey(
          Schema.NonEmptyString.annotate({ description: "Of an app that does not come back to Loft itself" }),
        ),
        username: Schema.optionalKey(
          Schema.NonEmptyString.annotate({ description: "Of a login. With it, a token that is copied becomes one" }),
        ),
        sites: Schema.optionalKey(
          Schema.Array(Schema.NonEmptyString).annotate({
            description: "Of a login, where it may be filled in: `example.com`, or `*.example.com` for all below it",
          }),
        ),
        secret: Schema.optionalKey(
          Schema.RedactedFromValue(Schema.NonEmptyString).annotate({
            description: "The client secret, the token or the password",
          }),
        ),
        from: Schema.optionalKey(
          Schema.NonEmptyString.annotate({
            description:
              "In place of `secret`: the token or login to copy, by its name in `list_credentials`. It stays where it is. Keys and accounts of services cannot be copied",
          }),
        ),
        replaces: Schema.optionalKey(
          Schema.NonEmptyString.annotate({
            description:
              "The login that gets this as its password, by its name, such as `bitwarden/figma`. Its user name, sites, codes and passkey stay, and the password from before is kept there for a while. Takes `secret` or `from`, and nothing else",
          }),
        ),
        name: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Such as `figma-token`" })),
        description: Schema.optionalKey(
          Schema.String.annotate({ description: "What it is for. In a vault, the title of its entry" }),
        ),
        kept_in: Schema.optionalKey(
          Schema.NonEmptyString.annotate({
            description: "`loft`, as without it, or a vault that Loft may write to, such as `bitwarden`",
          }),
        ),
        kept_for: keptFor,
      }),
      resumable: true,
      run: Effect.fnUntraced(function* (input, call) {
        const { callId } = call;
        const { kept_for: whose } = input;
        const isOfService = input.service !== undefined || input.client_id !== undefined;
        if (whose !== undefined && isOfService) {
          return yield* Tool.failed(
            `Only a token or a login without a \`service\` can be kept for this ${whose} alone.`,
          );
        }
        const isPut =
          input.from !== undefined ||
          input.replaces !== undefined ||
          (input.kept_in !== undefined && input.kept_in !== OWN_STORE);
        if (isPut && isOfService) {
          return yield* Tool.failed("What is of a `service` stays in Loft, which signs in with it.");
        }
        if (input.from !== undefined && input.secret !== undefined) {
          return yield* Tool.failed("Give either `secret` or `from`.");
        }
        /** What a call that goes on after a restart has of its secret is only stars. */
        const secret = Effect.suspend(() =>
          input.secret !== undefined && isHidden(Redacted.value(input.secret))
            ? Effect.fail(Tool.failed("These are only stars, and the secret is not known any more. Take it once more."))
            : Effect.succeed(input.secret),
        );
        const needed = Effect.filterOrFail(secret, Predicate.isNotUndefined, () => Tool.failed("`secret` is missing."));

        if (isPut) {
          const {
            service: _service,
            address: _address,
            other: _other,
            client_id: _app,
            callback: _callback,
            secret: _secret,
            ...given
          } = input;
          return yield* put(given, call, yield* newIdOf(callId), needed);
        }

        if (input.client_id !== undefined) {
          const { client_id: clientId, callback, name: called = null } = input;
          const newId = yield* newIdOf(callId);
          if ((yield* connections.appMadeAs(newId)) === undefined) {
            const { at, service, place } = yield* placeOfApp(input);
            // It gives nobody access: the person is asked about the account, unless a rule or a level says otherwise.
            yield* ask(
              callId,
              `app/${new URL(at).host}`,
              { App: called, Service: `${service}, ${at}`, "Client ID": clientId },
              "allow",
            );
            const value = (yield* secret) ?? null;
            const app = { ...(yield* place), name: called, clientId, secret: value };
            yield* Effect.catchTag(
              connections.createApp(callback === undefined ? app : { ...app, callback }, newId),
              ["NotFound", "Rejected"],
              Tool.toFailure,
            );
          }
          const app = (yield* connections.known).apps.find(({ id }) => id === newId);
          return app === undefined
            ? yield* Tool.failed("The app was removed meanwhile.")
            : `The app is kept as “${app.name}”. Give that name to \`sign_in\`.`;
        }

        if (input.service !== undefined) {
          const service = yield* serviceNamed(input.service);
          const { username } = input;
          const way = username === undefined ? "Token" : "Login";
          const method = service.methods.find(({ _tag }) => _tag === way);
          if (method === undefined) {
            return yield* Tool.failed(`${service.name} is not signed in to with ${WAYS[way]}.`);
          }
          const address = yield* addressFor(service, method, input.address);
          const called = input.name === undefined ? null : yield* nameFrom(input.name);
          return yield* keptOnceAgreed(
            call,
            (newId) =>
              Effect.flatMap(needed, (value) =>
                Effect.catchTag(
                  connections.connect(
                    {
                      service: service.id,
                      address,
                      method: method.id,
                      name: called,
                      zones: NO_ZONE,
                      again: null,
                      value:
                        username === undefined
                          ? { _tag: "Token", token: value }
                          : { _tag: "Login", username, password: value },
                    },
                    newId,
                  ),
                  ["NotFound", "Rejected"],
                  Tool.toFailure,
                ),
              ),
            { Service: `${service.name}, ${address}` },
          );
        }

        const { username, description = "" } = input;
        if (input.name === undefined) {
          return yield* Tool.failed("Give it a `name`, or say of which `service` it is.");
        }
        const called = yield* nameFrom(input.name);
        const sites = yield* sitesFrom(input, username);
        const ref = whose === "project" ? refInProject(called, (yield* meant()).id) : credentialRefOf(called);
        return yield* keptOnceAgreed(
          call,
          (newId) =>
            Effect.flatMap(needed, (value) =>
              Effect.as(
                Effect.catchTag(
                  credentials.create(
                    {
                      ref,
                      description,
                      zones: NO_ZONE,
                      madeAs: newId,
                      login: sites === undefined ? undefined : { sites },
                    },
                    username === undefined ? { _tag: "Secret", value } : { _tag: "Login", username, password: value },
                  ),
                  ["NotFound", "Rejected"],
                  Tool.toFailure,
                ),
                ref,
              ),
            ),
          { "What for": description, "User name": username ?? null, Sites: sitesSaid(sites ?? [], []) },
          whose,
        );
      }),
    }),
    Tool.own({
      name: "sign_in",
      rareFor: "sign-ins and secrets",
      description:
        "Sign in to a service by an app of `list_services`. With `app` you get the page to open in a browser of yours. Go through it, then call this again with `came_to`: the whole address where the browser ended up, also if that page did not open. The person is asked before the account is kept.",
      input: Schema.Struct({
        app: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Its name" })),
        came_to: Schema.optionalKey(Schema.NonEmptyString),
      }),
      resumable: true,
      run: Effect.fnUntraced(function* ({ app: wanted, came_to: cameTo }, { callId }) {
        if (cameTo !== undefined) {
          const came = cameBackWith(URL.parse(cameTo.trim())?.searchParams ?? new URLSearchParams());
          if (came === undefined) {
            return yield* Tool.failed(
              "Nobody comes back from a sign-in with this address: it has no `code` and `state`. Give the whole one where the browser is after the last step.",
            );
          }
          const { ref, service, login } = yield* Effect.catchTag(
            connections.finishFor(threadId, new URLSearchParams(came), (arrived) =>
              Effect.gen(function* () {
                yield* ask(callId, arrived.ref, {
                  Service: `${arrived.service}, ${arrived.address}`,
                  Account: arrived.login ?? "the service does not say whose",
                  Zone: yield* zoneNames(arrived.zones),
                  Scopes: arrived.scopes.join(", "),
                });
                yield* yield* Tool.CallNeedsEnd;
              }),
            ),
            ["NotFound", "Rejected", "SignInFailed"],
            Tool.toFailure,
          );
          return `Signed in to ${service}${login === null ? "" : ` as ${login}`}. The account is kept as \`${ref}\`. Name it in the \`credentials\` of \`bash\`.\n\n${usesOf(["oauth"])}`;
        }
        const { services, apps } = yield* connections.known;
        const app = apps.find((one) => one.name === wanted);
        const method = services.find(({ id }) => id === app?.service)?.methods.find(({ _tag }) => _tag === "OAuth");
        if (app === undefined || method === undefined) {
          return yield* Tool.failed(
            wanted === undefined
              ? "Say by which `app`, or where the browser `came_to`."
              : `There is no app "${wanted}". \`list_services\` names those of a service.`,
          );
        }
        yield* yield* Tool.CallNeedsEnd;
        const { page } = yield* Effect.catchTag(
          connections.start(
            {
              service: app.service,
              address: app.address,
              method: method.id,
              name: null,
              zones: onlyIn(yield* zone),
              again: null,
              settings: "keychain",
              app: app.id,
            },
            { origin: home, browser: { threadId } },
          ),
          ["NotFound", "Rejected"],
          Tool.toFailure,
        );
        return `Open this page, within an hour:\n\n${page}`;
      }),
    }),
  ];
});
