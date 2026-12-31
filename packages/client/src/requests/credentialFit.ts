import type { Connection, Connections, Service } from "@loft/domain/Connection";
import { isKey } from "@loft/domain/Credential";
import type { Credential, CredentialRef } from "@loft/domain/Credential";
import { hostOf, isSamePlace, isSameService } from "@loft/domain/CredentialAsk";
import type { CredentialAsk } from "@loft/domain/CredentialAsk";
import type { Project } from "@loft/domain/Project";
import type { Zone } from "@loft/domain/Zone";
import { isIn, isInNone } from "@loft/domain/Zones";
import * as SearchWords from "@loft/utils/SearchWords";

// Which credential an agent may mean that asks for one. It is only chosen for the person, who sees why, and sends it.

export interface Fit {
  readonly ref: CredentialRef;
  /** What it was chosen by. */
  readonly why: string;
}

type Said = Pick<CredentialAsk, "service" | "address">;
const whereOf = (address: string): string => hostOf(address) ?? address;

/** What it is asked for, in a word, as far as the agent says. */
export const calledOf = ({ service, address }: Said): string | undefined =>
  service ?? (address === undefined ? undefined : whereOf(address));

/** The same for a person to decide by: also where it is to be used, whatever the agent calls it. */
export const placeOf = (said: Said): string | undefined =>
  said.service === undefined || said.address === undefined
    ? calledOf(said)
    : `${said.service} (${whereOf(said.address)})`;

const placed = ({ service, address }: Connection, services: ReadonlyArray<Service>) => ({
  service: services.find(({ id }) => id === service)?.name ?? service,
  address,
});

/** The service that one can sign in to for it. */
export const serviceFor = (
  ask: CredentialAsk,
  { services, connections }: Pick<Connections, "services" | "connections">,
): Service | undefined =>
  services.find(
    (service) =>
      service.methods.length > 0 &&
      // Which address of it they enter themselves.
      (isSameService(ask, { service: service.name }) ||
        isSamePlace(ask, { address: service.address }) === true ||
        // One of a person's own, which they have signed in to before.
        connections.some((one) => one.service === service.id && isSamePlace(ask, { address: one.address }) === true)),
  );

interface Known extends Pick<Connections, "services" | "connections"> {
  /** Those that can be chosen. */
  readonly credentials: ReadonlyArray<Credential>;
  /** What agents were given before who asked for the same. */
  readonly before: ReadonlyArray<CredentialRef>;
}

/** Those that fit, with what each fits by, the best first. More than one with the same words fit as well as each other. */
export function fitsOf(ask: CredentialAsk, { credentials, services, connections, before }: Known): ReadonlyArray<Fit> {
  const place = calledOf(ask);
  const words = [ask.service, ask.address === undefined ? undefined : hostOf(ask.address)].flatMap((one) =>
    one === undefined || one.trim() === "" ? [] : [SearchWords.of(one)],
  );
  const ways: ReadonlyArray<readonly [why: string, fits: (credential: Credential) => boolean]> = [
    [`Given for ${place ?? "this"} before`, ({ ref }) => before.includes(ref)],
    [
      `Signed in to ${place ?? "it"}`,
      ({ ref }) => connections.some((one) => one.ref === ref && isSamePlace(ask, placed(one, services)) === true),
    ],
    [
      `Its name or description mentions ${place ?? ""}`,
      ({ ref, description }) => words.some((word) => SearchWords.areIn(`${ref}\n${description}`, word)),
    ],
    ["The only key of this kind", ({ kind }) => isKey(kind) && credentials.length === 1],
  ];
  // Each by the best that there is to say of it.
  return ways.flatMap(([why, fits], index) =>
    credentials
      .filter((one) => fits(one) && !ways.slice(0, index).some(([, better]) => better(one)))
      .map(({ ref }): Fit => ({ ref, why })),
  );
}

/** The one that fits best; nothing where another one fits as well. */
export const bestOf = ([first, second]: ReadonlyArray<Fit>): Fit | undefined =>
  first?.why === second?.why ? undefined : first;

/** Why a credential cannot be given to a conversation, by its zone and the line of its projects. */
export const whyNotIn =
  (zone: Zone | undefined, line: ReadonlyArray<Pick<Project, "id">>) =>
  ({ zones, projectId }: Credential): string | undefined =>
    projectId !== undefined
      ? line.some(({ id }) => id === projectId)
        ? undefined
        : "It belongs to another project"
      : zone !== undefined && !isIn(zones, zone.id)
        ? `Not available in the zone ${zone.name}`
        : isInNone(zones)
          ? "Not in any zone, so no thread can use it"
          : undefined;
