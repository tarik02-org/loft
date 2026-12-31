import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import * as Schema from "effect/Schema";

import { BrowserId } from "./Browser.ts";

export const PortNumber = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }));
export const isPortNumber = Schema.is(PortNumber);

/** A port of an environment, for the browsers of a project. */
export const PortRef = Schema.Struct({ projectId: ProjectId, environmentId: EnvironmentId, port: PortNumber });
export type PortRef = typeof PortRef.Type;

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
/** `https://app.example.com`, `app.test:8080`, or `*.example.com` for all that is below a name. */
const ADDRESS = new RegExp(`^(?:(https?)://)?((?:\\*\\.)?${LABEL}(?:\\.${LABEL})*)(?::([0-9]{1,5}))?/?$`);

/** An address that stands for a port. Browsers of the project are led there in the place of whoever has that name. */
const Address = Schema.String.check(Schema.isPattern(ADDRESS), Schema.isMaxLength(270));

interface AddressParts {
  /** None stands for both. */
  readonly scheme: "http" | "https" | undefined;
  readonly name: string;
  readonly port: number | undefined;
}

/** What an address says, however it was written; nothing if it is none. */
export function readAddress(text: string): AddressParts | undefined {
  const [, scheme, name, port] = ADDRESS.exec(text.trim().toLowerCase()) ?? [];
  const number = port === undefined ? undefined : Number(port);
  if (name === undefined || (number !== undefined && !isPortNumber(number))) {
    return undefined;
  }
  // Numbers alone are an address of a machine and no name.
  if (/^[0-9.]+$/.test(name)) {
    return undefined;
  }
  return { scheme: scheme === "http" || scheme === "https" ? scheme : undefined, name, port: number };
}

/** The one way to write it, by which it is kept. */
export const writeAddress = ({ scheme, name, port }: AddressParts): string =>
  `${scheme === undefined ? "" : `${scheme}://`}${name}${port === undefined ? "" : `:${port}`}`;

/** Whether it is what each environment has by itself: `localhost`, and `studio.localhost`. */
export const isOwnName = (name: string): boolean => name === "localhost" || name.endsWith(".localhost");

/** What nobody else can have, so that no site is replaced: names of one's own machine, and those kept for tests. */
export const isNobodys = (name: string): boolean => isOwnName(name) || name === "test" || name.endsWith(".test");

export const Lead = Schema.Struct({ ...PortRef.fields, address: Address });
export type Lead = typeof Lead.Type;

export const PortHere = Schema.Struct({
  port: PortNumber,
  /** What listens there, if that is known. */
  program: Schema.NullOr(Schema.String),
  isListening: Schema.Boolean,
  /** Whether a command or a shell of the project listens there: browsers of the project may go there then. */
  isOwn: Schema.Boolean,
  /** Whether somebody has opened it. */
  isOpen: Schema.Boolean,
  addresses: Schema.Array(Schema.String),
});
export type PortHere = typeof PortHere.Type;

/** An environment of a project, with its ports. */
export const PortsHere = Schema.Struct({
  environmentId: EnvironmentId,
  name: Schema.String,
  /** Whether `localhost` is this one. Each is `<name>.localhost` too. */
  isMain: Schema.Boolean,
  ports: Schema.Array(PortHere),
});
export type PortsHere = typeof PortsHere.Type;

/** What a page of a browser wanted, and was not let to or did not find. */
export const Missed = Schema.Struct({
  browserId: BrowserId,
  environmentId: Schema.NullOr(EnvironmentId),
  /** Of the environment, or what the page called it if there is no such. */
  name: Schema.String,
  port: PortNumber,
  /** `closed`: nobody listens there. `away`: the environment cannot be reached. */
  why: Schema.Literals(["notOpen", "closed", "away"]),
});
export type Missed = typeof Missed.Type;
