import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { CraftId } from "@loft/plugin-crafts/contract/CraftId";
import * as Schema from "effect/Schema";

export const PortalId = Schema.String.pipe(Schema.brand("PortalId"));
export type PortalId = typeof PortalId.Type;

export const PortNumber = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }));
export const isPortNumber = Schema.is(PortNumber);

/** What a portal leads to: a port of an environment, or a page that an agent has made, as it was shown last. */
export const Target = Schema.Union([
  Schema.TaggedStruct("Port", { environmentId: EnvironmentId, port: PortNumber }),
  Schema.TaggedStruct("Craft", { craftId: CraftId }),
]);
export type Target = typeof Target.Type;

/** Who may see it: the person, whoever has the link, or everybody. */
export const Audience = Schema.Literals(["me", "link", "everybody"]);
export type Audience = typeof Audience.Type;

/** How long it is open. */
export const Lasting = Schema.Literals(["hour", "day", "week", "closed"]);
export type Lasting = typeof Lasting.Type;

const HOUR = 3_600_000;
const MILLISECONDS: Readonly<Record<Lasting, number | null>> = {
  hour: HOUR,
  day: 24 * HOUR,
  week: 7 * 24 * HOUR,
  closed: null,
};
/** When one is over that is opened now, in milliseconds since the epoch; `null` for one that somebody has to close. */
export const untilOf = (lasts: Lasting, now: number): number | null => {
  const milliseconds = MILLISECONDS[lasts];
  return milliseconds === null ? null : now + milliseconds;
};

const PortalName = Schema.NonEmptyString.check(Schema.isMaxLength(60));

export const OpenPortal = Schema.Struct({
  projectId: ProjectId,
  target: Target,
  name: PortalName,
  audience: Audience,
  lasts: Lasting,
});
export type OpenPortal = typeof OpenPortal.Type;

export const Portal = Schema.Struct({
  id: PortalId,
  projectId: ProjectId,
  target: Target,
  name: Schema.String,
  audience: Audience,
  /** `studio-kxwpt`, below the domain. */
  label: Schema.String,
  /** What opens it: with the secret, where it is for whoever has the link. */
  url: Schema.String,
  /** In milliseconds since the epoch; `null` until somebody closes it. */
  until: Schema.NullOr(Schema.Finite),
});
export type Portal = typeof Portal.Type;

export const isOver = ({ until }: Pick<Portal, "until">, now: number): boolean => until !== null && until <= now;

export class PortalProblem extends Schema.TaggedError<PortalProblem>()("PortalProblem", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
/** `pages.example.com`. */
const DOMAIN = new RegExp(`^${LABEL}(?:\\.${LABEL})*\\.(?=[a-z0-9-]*[a-z])${LABEL}$`);

/** A domain however somebody has written it, such as `*.Pages.example.com`; nothing if it is none. */
export function readDomain(text: string): string | undefined {
  const domain = text
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^\*\./, "")
    .replace(/\/$/, "");
  return domain.length <= 200 && DOMAIN.test(domain) ? domain : undefined;
}

/** What listens in an environment of a project. */
export const PortsThere = Schema.Struct({
  environmentId: EnvironmentId,
  name: Schema.String,
  isMain: Schema.Boolean,
  ports: Schema.Array(Schema.Struct({ port: PortNumber, program: Schema.NullOr(Schema.String) })),
});
export type PortsThere = typeof PortsThere.Type;
