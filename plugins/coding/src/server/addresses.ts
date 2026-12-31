import { remotePlace } from "@loft/domain/Repository";
import * as UrlPath from "@loft/utils/UrlPath";

/** The repository on the host at `address` that a git remote is of; nothing if it is of another host, or no name. */
export function repositoryOn(address: string, remote: string): string | undefined {
  const place = remotePlace(remote);
  const { hostname, pathname } = new URL(address);
  if (place === undefined || place.host !== hostname.toLowerCase() || !UrlPath.canHold(place.path)) {
    return undefined;
  }
  // A host below a path of its own has it in web addresses, but not in those for SSH.
  const under = `${pathname.replace(/^\/|\/$/g, "")}/`;
  return under !== "/" && place.path.startsWith(under) ? place.path.slice(under.length) : place.path;
}
