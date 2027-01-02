import type { Link } from "./chain.ts";
import { managerIn } from "./chain.ts";

// What somebody hears who wants to change something that Flux applies.

/** `HelmRelease shop/web`, from `shop/HelmRelease.helm.toolkit.fluxcd.io/web`. */
const called = (resource: string): string => {
  const parts = resource.split("/");
  const [kind = ""] = (parts.at(-2) ?? "").split(".");
  return `${kind} ${[...parts.slice(0, -2), parts.at(-1)].join("/")}`;
};

/** A source that one can change: a chart is somebody else's, and its values are in what applies the release. */
const isOwnSource = ({ source }: Link): boolean =>
  source !== undefined && !/\/Helm(?:Repository|Chart)\./.test(source.resource);

export interface Managed {
  /** For the person, on the card. */
  readonly doubt: string;
  /** For the agent, in place of doing it. */
  readonly instead: string;
}

/** By what of Flux it is applied, and where that is from; nothing where nobody undoes a change. */
export function managedBy(name: string, links: ReadonlyArray<Link>): Managed | undefined {
  const manager = managerIn(links);
  if (manager === undefined) {
    return undefined;
  }
  const from = links.find(isOwnSource)?.source;
  const place =
    from === undefined
      ? ""
      : ` It comes from ${from.path === undefined ? "" : `${from.path} of `}${from.url ?? called(from.resource)}.`;
  const doubt = `${called(manager.resource)} applies ${name} with Flux, which will undo this.`;
  return {
    doubt: `${doubt}${place}`,
    instead: `${doubt}${place} Change it there instead. Nothing was done. If the person wants it changed in the cluster all the same, call it again with \`despiteFlux\`.`,
  };
}
