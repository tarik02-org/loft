import type { Service } from "@loft/domain/Connection";
import { credentialRefOf } from "@loft/domain/Credential";
import type { Credential, CredentialKind, CredentialRef } from "@loft/domain/Credential";
import type { AskedKind, CredentialAsk } from "@loft/domain/CredentialAsk";
import { showHidden } from "@loft/domain/hiddenText";
import { credentialChain } from "@loft/domain/Permission";
import { heardIn, sayingsIn } from "@loft/domain/Policy";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { Request } from "@loft/domain/Request";
import type { ZoneId } from "@loft/domain/Zone";
import { useConnections, useSignedIn } from "@loft/plugin/client/known";

import { useProjectOf } from "#/answering/useProjectOf.ts";
import { useCredentials, usePolicies, useProjects, useZones } from "#/queries/lists.ts";
import { useGivenBefore } from "#/queries/requests.ts";
import { bestOf, calledOf, fitsOf, whyNotIn } from "#/requests/credentialFit.ts";

const KINDS: Readonly<Record<AskedKind, ReadonlyArray<CredentialKind>>> = {
  secret: ["secret", "oauth"],
  login: ["login"],
  ssh: ["ssh"],
  age: ["age"],
  gpg: ["gpg"],
};
const NAMES: Readonly<Record<AskedKind, string>> = {
  secret: "token",
  login: "login",
  ssh: "ssh-key",
  age: "age-key",
  gpg: "gpg-key",
};

interface CredentialAsked {
  readonly request: Request;
  readonly ask: CredentialAsk;
  /** Of the thread that asks. */
  readonly zoneId: ZoneId;
  /** The one that somebody can sign in to for it. */
  readonly service: Service | undefined;
}

/** What an agent that asks for a secret may be given, and which of that it probably means. */
export function useCredentialAsk({ request, ask, zoneId, service }: CredentialAsked) {
  const credentials = useCredentials();
  const connections = useConnections();
  const signedIn = useSignedIn();
  const projectId = useProjectOf(request)?.id ?? null;
  const projects = useProjects();
  const policies = usePolicies();
  const zone = useZones().find(({ id }) => id === zoneId);
  const before = useGivenBefore(request.id);
  const line = lineTo(byId(projects), projectId);
  const sayings = sayingsIn(policies, { zoneId, projectIds: line.map(({ id }) => id) });
  const isDenied = (ref: CredentialRef) => heardIn(credentialChain(ref), sayings)?.word === "never";
  const place = calledOf(ask);
  const name = ask.name ?? (place === undefined ? NAMES[ask.kind] : `${place}-${NAMES[ask.kind]}`);
  // A sign-in to what is asked for may be a user name with a token.
  const isOfService = ({ ref }: Credential) =>
    service !== undefined && connections.connections.some((one) => one.ref === ref && one.service === service.id);
  const whyNot = (credential: Credential) =>
    credential.kind === "login" && ask.kind !== "login" && !isOfService(credential)
      ? "This is a login, not a token"
      : (whyNotIn(zone, line)(credential) ??
        (isDenied(credential.ref) ? "Your policies don't let agents use it" : undefined));
  const kinds: ReadonlyArray<CredentialKind> = service === undefined ? KINDS[ask.kind] : [...KINDS[ask.kind], "login"];
  const fitting = credentials.filter(
    (one) => one.isOfThread !== true && kinds.includes(one.kind) && whyNot(one) === undefined,
  );
  const isNewNever = isDenied(credentialRefOf(name.toLowerCase().replaceAll(/\s+/g, "-")));
  const fits = fitsOf(ask, { ...connections, credentials: fitting, before }).map(({ ref, why }) => ({
    ref,
    // It has the agent's word for the place in it.
    why: showHidden(why),
  }));
  const justSignedIn = signedIn?.end === "done" ? fits.find(({ ref }) => ref === signedIn.connection) : undefined;
  return {
    line,
    kinds,
    /** What a new one is called. */
    name,
    /** Whether the agent says what it is for. */
    hasPlace: place !== undefined,
    whyNot,
    fits,
    /** The one that is chosen for the person. */
    fit: justSignedIn ?? bestOf(fits),
    /** Whether no new one may be given, and whether nothing at all. */
    isNewNever,
    isNever: isNewNever && fitting.length === 0,
  };
}
