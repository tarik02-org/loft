import * as Schema from "effect/Schema";

import type { CredentialKind } from "./Credential.ts";
import { CredentialName } from "./Keychain.ts";

/** What an agent asks for when it needs a secret. All of it is its own word, which may be a stranger's. */
export const CredentialAsk = Schema.TaggedStruct("Credential", {
  kind: Schema.Literals(["secret", "login", "ssh", "age", "gpg"]),
  /** What it needs it for. */
  purpose: Schema.String,
  /** What it is of, such as `GitHub`. */
  service: Schema.optionalKey(Schema.String),
  /** Where it is used. */
  address: Schema.optionalKey(Schema.String),
  /** What a new one may be called. */
  name: Schema.optionalKey(CredentialName),
});
export type CredentialAsk = typeof CredentialAsk.Type;
export type AskedKind = CredentialAsk["kind"];

/** What serves for each. A token may also be what a sign-in gave. */
const SERVES: Readonly<Record<AskedKind, ReadonlyArray<CredentialKind>>> = {
  secret: ["secret", "oauth", "login"],
  login: ["login"],
  ssh: ["ssh"],
  age: ["age"],
  gpg: ["gpg"],
};
export const servesFor = (asked: AskedKind, kind: CredentialKind): boolean => SERVES[asked].includes(kind);

type Placed = Pick<CredentialAsk, "service" | "address">;

/** The host of an address, also of one without `https://`, or as git writes it. */
export const hostOf = (address: string): string | undefined => {
  const text = address.trim();
  const [, ofGit] = /^[\w.-]+@([\w.-]+):(?!\/\/)/.exec(text) ?? [];
  const host = ofGit ?? URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)?.host;
  return host === undefined || host === "" ? undefined : host.toLowerCase();
};
/** The name of a service without what is written now this way and now that. */
const wordOf = (service: string): string => service.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, "");

/** The service of a host by its name: `github` in `api.github.com`. */
const isAt = (service: string, host: string): boolean =>
  service.length > 2 && host.split(".").some((part) => wordOf(part) === service);

/** Whether one is the other, or a part of it: `api.github.com` is at `github.com`. */
const isSameHost = (one: string, other: string): boolean =>
  one === other || one.endsWith(`.${other}`) || other.endsWith(`.${one}`);

/** Whether both are called the same. */
export const isSameService = (one: Placed, other: Placed): boolean =>
  one.service !== undefined && other.service !== undefined && wordOf(one.service) === wordOf(other.service);

/**
 * Whether two are about the same service or address; nothing if one of them does not say. Where both have an address, that
 * decides, whatever they are called: a stranger may have told an agent to ask for the token of one for another.
 */
export function isSamePlace(one: Placed, other: Placed): boolean | undefined {
  const [host, otherHost] = [one, other].map(({ address }) => (address === undefined ? undefined : hostOf(address)));
  const [service, otherService] = [one, other].map((said) =>
    said.service === undefined || wordOf(said.service) === "" ? undefined : wordOf(said.service),
  );
  if (host !== undefined && otherHost !== undefined) {
    return isSameHost(host, otherHost);
  }
  if (host !== undefined && otherService !== undefined) {
    return isAt(otherService, host);
  }
  if (otherHost !== undefined && service !== undefined) {
    return isAt(service, otherHost);
  }
  return service === undefined || otherService === undefined ? undefined : service === otherService;
}

/** Whether an agent asks again for what it has asked for, in other words perhaps. */
export const isSameAsk = (one: CredentialAsk, other: CredentialAsk): boolean => {
  const saysNowhere = [one, other].every(({ service, address }) => service === undefined && address === undefined);
  return isSamePlace(one, other) ?? (saysNowhere && one.kind === other.kind);
};
