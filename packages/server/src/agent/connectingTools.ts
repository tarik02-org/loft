import type { CallId } from "@loft/domain/CallId";
import { addressOf, OtherService, pageAt } from "@loft/domain/Connection";
import type { Service, SignInMethod } from "@loft/domain/Connection";
import { credentialRefOf, plainRef, refInProject } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { isHidden } from "@loft/domain/OwnTool";
import { isSecretHandle } from "@loft/domain/SecretHandle";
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

const INVALID_HANDLE = "This secret handle is unknown or no longer valid. Capture the secret again in the same script.";

/** Where a service's own address is, or what is wrong with the address that an agent gave. */
const addressFor = (service: Service, method: SignInMethod, given: string | undefined) => {
  const usual = (method._tag === "OAuth" ? method.address : null) ?? service.address;
  const address = given === undefined ? usual : addressOf(given);
  return address === undefined
    ? Tool.failed(`\`${given}\` is no address of a service. Write it as \`${service.address}\``)
    : Effect.succeed(address);
};

const isFailure = Schema.is(Tool.ToolFailure);
/** What an agent does whose errors it can do something about. */
const told = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E | Tool.ToolFailure, R>) =>
  Effect.mapError(effect, (error) => (isFailure(error) ? error : Tool.toFailure(error)));

/** With which an agent sets up a connection: what there is to sign in to, what that takes, and the way there and back. */
export const makeConnectingTools = Effect.fnUntraced(function* (
  { id: threadId, projectId }: Pick<Thread.Thread, "id" | "projectId">,
  offered: Effect.Effect<ReadonlyArray<OfferedCredential>>,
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
        place: told(
          Effect.map(connections.saveService(described), (saved) => ({ service: saved.id, address: saved.address })),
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
    whose: KeptFor,
    before?: string,
  ) {
    const { zoneId } = yield* Effect.orDie(projects.get(projectId));
    const project = yield* meant();
    const newId = yield* newIdOf(callId);
    const where = whoseSaid(whose, project) ?? { Zone: yield* zoneNames(onlyIn(zoneId)) };
    // Handles survive a restart, so approval can precede both storing and checking the token at a service.
    if (before !== undefined) {
      yield* ask(callId, before, { ...facts, ...where });
    }
    const ref = (yield* credentials.madeAs(newId)) ?? (yield* make(newId));
    if (before !== plainRef(ref)) {
      const account = (yield* connections.get(ref))?.login ?? null;
      yield* ask(callId, plainRef(ref), { ...facts, Account: account, ...where }).pipe(
        Effect.onExit((exit) =>
          Exit.isSuccess(exit) || (Exit.hasInterrupts(exit) && resumes()) ? Effect.void : credentials.remove(ref),
        ),
      );
    }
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
        : told(
            credentials.write(
              { ref, description: kept.description, zones: eitherOf(kept.zones, onlyIn(zoneId)) },
              undefined,
            ),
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
        "Keep a token, a login, or an app that you made at a service for `sign_in`. Do it in `codemode`: take the secret (or its `loft:secret/<id>` handle) from the tool that shows it and pass it on, without returning or printing it, so it stays out of this conversation. It is hidden in the script from then on.",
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
        username: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Of a login" })),
        secret: Schema.optionalKey(
          Schema.RedactedFromValue(Schema.NonEmptyString).annotate({
            description: "The client secret, the token, the password, or a `loft:secret/<id>` handle from this script",
          }),
        ),
        name: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Such as `figma-token`" })),
        description: Schema.optionalKey(Schema.String.annotate({ description: "What it is for" })),
        kept_for: keptFor,
      }),
      resumable: true,
      run: Effect.fnUntraced(function* (input, call) {
        const { callId } = call;
        const { kept_for: whose } = input;
        if (whose !== undefined && (input.service !== undefined || input.client_id !== undefined)) {
          return yield* Tool.failed(
            `Only a token or a login without a \`service\` can be kept for this ${whose} alone.`,
          );
        }
        const rawSecret = input.secret === undefined ? undefined : Redacted.value(input.secret);
        const handle = rawSecret !== undefined && isSecretHandle(rawSecret) ? rawSecret : undefined;
        if (handle !== undefined && (yield* (yield* Tool.CallSecrets).describe(handle)) === undefined) {
          return yield* Tool.failed(INVALID_HANDLE);
        }
        const secret = Effect.gen(function* () {
          if (input.secret === undefined) {
            return undefined;
          }
          if (isHidden(Redacted.value(input.secret))) {
            return yield* Tool.failed("These are only stars, and the secret is not known any more. Take it once more.");
          }
          if (handle !== undefined) {
            const resolved = yield* (yield* Tool.CallSecrets).resolve(handle);
            if (resolved === undefined) {
              return yield* Tool.failed(INVALID_HANDLE);
            }
            return resolved.value;
          }
          return input.secret;
        });
        const needed = Effect.filterOrFail(secret, Predicate.isNotUndefined, () => Tool.failed("`secret` is missing."));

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
            yield* told(connections.createApp(callback === undefined ? app : { ...app, callback }, newId));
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
                told(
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
                ),
              ),
            { Service: `${service.name}, ${address}` },
            undefined,
            handle === undefined
              ? undefined
              : called === null
                ? `${service.id}/${new URL(address).host}`
                : plainRef(credentialRefOf(called)),
          );
        }

        const { username, description = "" } = input;
        if (input.name === undefined) {
          return yield* Tool.failed("Give it a `name`, or say of which `service` it is.");
        }
        const called = yield* nameFrom(input.name);
        const ref = whose === "project" ? refInProject(called, (yield* meant()).id) : credentialRefOf(called);
        return yield* keptOnceAgreed(
          call,
          (newId) =>
            Effect.flatMap(needed, (value) =>
              Effect.as(
                told(
                  credentials.create(
                    { ref, description, zones: NO_ZONE, madeAs: newId },
                    username === undefined ? { _tag: "Secret", value } : { _tag: "Login", username, password: value },
                  ),
                ),
                ref,
              ),
            ),
          { "What for": description, "User name": username ?? null },
          whose,
          handle === undefined ? undefined : plainRef(ref),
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
          const { ref, service, login } = yield* told(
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
        const { page } = yield* told(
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
        );
        return `Open this page, within an hour:\n\n${page}`;
      }),
    }),
  ];
});
