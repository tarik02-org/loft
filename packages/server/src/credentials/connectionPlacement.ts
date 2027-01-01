import { atomically } from "@loft/database/statements";
import { ServiceId } from "@loft/domain/Connection";
import type { Connect, StartSignIn } from "@loft/domain/Connection";
import { credentialNameOf, credentialRefOf, isOfProject } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { NotFound, Rejected } from "@loft/domain/error";
import { eitherOf, NO_ZONE } from "@loft/domain/Zones";
import * as FreeName from "@loft/utils/FreeName";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ConnectionStore } from "./ConnectionStore.ts";
import { Credentials } from "./Credentials.ts";
import type { Method } from "./described.ts";
import { isBy } from "./OAuthApps.ts";
import type { DescribedService } from "./otherServices.ts";
import { invalid } from "./serviceDirectory.ts";
import type { CredentialValue, ServiceGrant } from "./value.ts";

/** Why a sign-in was not kept, or did not get so far. `end` is what its page says then. */
export class SignInFailed extends Schema.TaggedError<SignInFailed>()("SignInFailed", {
  end: Schema.Literals(["client", "denied", "other", "failed"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

type Wanted = Pick<Connect, "service" | "address" | "method" | "name" | "zones" | "again"> &
  Pick<StartSignIn, "mcpServer">;
/** A way to sign in to a service. */
interface Way {
  readonly service: DescribedService;
  readonly method: Method;
}

const nameOf = (...parts: ReadonlyArray<string>): string =>
  parts
    .filter((part) => part !== "")
    .join("-")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, 90);

const grantOf = (value: CredentialValue) =>
  value._tag === "OAuth" && value.renewal._tag === "Service" ? value.renewal.grant : undefined;

/** Tells apart accounts by where and who they are. One that a person described is known by the name they gave it. */
const nameFor = ({ other }: DescribedService, address: string, login: string | null): string => {
  const { host, pathname } = new URL(address);
  // Nothing may be left of a name in another alphabet.
  const own = other === undefined ? "" : nameOf(other.name).replace(/[^a-z0-9]+$/, "");
  return nameOf(...(own === "" ? [host, ...pathname.split("/")] : [own]), login ?? "");
};

/**
 * Where an account goes that somebody has signed in to: into a connection that is there, or into one of its own. The same
 * for a token that was entered and for a sign-in on a page.
 */
export const makeConnectionPlacement = Effect.fn("makeConnectionPlacement")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* ConnectionStore;
  const credentials = yield* Credentials;

  /** Under which name to keep a sign-in, and what is there under it. */
  const placeFor = Effect.fnUntraced(function* (
    wanted: Wanted,
    { service: described, method: way }: Way,
    login: string | null,
    by: ServiceGrant | undefined,
  ) {
    const { again, name, service, address, method, mcpServer } = wanted;
    const { who } = way;
    const all = yield* credentials.list;
    const connections = yield* store.every;
    const before = connections.find(({ ref }) => ref === again);
    if (before !== undefined && before.login !== null && before.login !== login) {
      if (login !== null) {
        return yield* new SignInFailed({
          end: "other",
          detail: `You signed in as ${login}, but this connection belongs to ${before.login}`,
        });
      }
      // All that uses the connection would go on as whoever this is.
      if (who !== undefined) {
        return yield* new SignInFailed({
          end: "failed",
          detail: `${described.name} didn't say who signed in, and this connection belongs to ${before.login}`,
        });
      }
    }
    // By the same app, the page gives the same account the same rights each time, so a second one would only be in the
    // way, unless a person chooses there what it opens. Of tokens they may well have several, for different things.
    const isForSame = ({ opens = [] }: ServiceGrant) =>
      !("opens" in way) || opens.some((one) => by?.opens?.includes(one) === true);
    const same =
      by !== undefined && name === null && login !== null
        ? yield* Effect.findFirst(
            connections.filter(
              (one) =>
                // Who signs in for a zone gets nothing into a project, and does not hear of one there.
                !isOfProject(one.ref) &&
                one.service === service &&
                one.address === address &&
                one.method === method &&
                one.login === login,
            ),
            ({ ref }) =>
              credentials.read(ref).pipe(
                Effect.map(
                  (value) =>
                    value._tag === "OAuth" &&
                    value.renewal._tag === "Service" &&
                    isBy(value.renewal.grant, by) &&
                    isForSame(value.renewal.grant),
                ),
                // One that does not open any more is of no use, and takes the new token.
                Effect.orElseSucceed(() => true),
              ),
          ).pipe(Effect.map(Option.getOrUndefined))
        : undefined;
    const known = all.find(({ ref }) => ref === (before ?? same)?.ref);
    if (known !== undefined) {
      // An MCP server has its account by name, in whatever zone that is. And who signs in again to one of the list was
      // asked for no zone.
      const added = before === undefined && mcpServer === undefined ? wanted.zones : NO_ZONE;
      return {
        before: known.ref,
        ref: known.ref,
        description: known.description,
        zones: eitherOf(known.zones, added),
      };
    }
    const [site, ...others] = by?.opens ?? [];
    const own = nameFor(described, site === undefined || others.length > 0 ? address : site, login);
    const taken = new Set(all.map((one) => credentialNameOf(one.ref)));
    // Nobody knows whether this is the same person as before, so it is an account of its own.
    const ref = credentialRefOf(name ?? (login === null && taken.has(own) ? FreeName.among(taken, own) : own));
    return { before: null, ref, description: undefined, zones: wanted.zones };
  });

  const keep = Effect.fnUntraced(
    function* (
      wanted: Wanted,
      { service, method }: Way,
      login: string | null,
      value: CredentialValue,
      madeAs?: string,
    ) {
      if (madeAs !== undefined) {
        // The same request may come a second time while the first one still asks the service.
        yield* store.alone(madeAs);
        const made = yield* credentials.madeAs(madeAs);
        if (made !== undefined) {
          return made;
        }
      }
      const place = yield* placeFor(wanted, { service, method }, login, grantOf(value));
      const credential = {
        ref: place.ref,
        description: place.description ?? `${service.name}${login === null ? "" : `, signed in as ${login}`}`,
        zones: place.zones,
      };
      const ref = yield* credentials.put(place.before, { ...credential, madeAs }, value);
      yield* store.keep({
        ref,
        service: ServiceId.make(service.id),
        address: wanted.address,
        method: wanted.method,
        login,
      });
      return ref;
    },
    atomically,
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  return {
    every: store.every,
    find: (ref: CredentialRef) => Effect.map(store.every, (all) => all.find((one) => one.ref === ref)),
    /** Refuses early what could not be kept in the end. */
    check: Effect.fnUntraced(function* ({ again, name, service, address }: Wanted) {
      if (again !== null) {
        const before = (yield* store.every).find(({ ref }) => ref === again);
        if (before === undefined) {
          return yield* new NotFound({ entity: "Credential", id: again });
        }
        return before.service === service && before.address === address
          ? undefined
          : yield* invalid(`${again} is of another service`);
      }
      const isTaken = name !== null && (yield* credentials.list).some(({ ref }) => ref === credentialRefOf(name));
      return isTaken ? yield* new Rejected({ reason: { _tag: "NameTaken" }, detail: "This name is taken" }) : undefined;
    }),
    /** Where `keep` would put it, and in which zones it is then. */
    placeOf: (wanted: Wanted, way: Way, login: string | null, value: CredentialValue) =>
      placeFor(wanted, way, login, grantOf(value)),
    keep,
  };
});
export type ConnectionPlacement = Effect.Success<ReturnType<typeof makeConnectionPlacement>>;
