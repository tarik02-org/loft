/** Where a git remote is: its host, and the repository there. Nothing for a folder of the same machine. */
export function remotePlace(remote: string): { readonly host: string; readonly path: string } | undefined {
  const url = remote.includes("://") ? URL.parse(remote) : null;
  // git@host:acme/app.git
  const [, scpHost, scpPath = ""] = url === null ? (/^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/.exec(remote) ?? []) : [];
  const host = url === null ? scpHost : url.hostname;
  const path = (url === null ? scpPath : url.pathname)
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");
  return host === undefined || host === "" || path === "" ? undefined : { host: host.toLowerCase(), path };
}

/**
 * One name for a repository, whichever way its remote is written: `github.com/acme/app`. Code hosts do not tell small
 * from capital letters. Nothing for a remote that is a folder, as another machine has another one there.
 */
export function repositoryOf(remote: string): string | undefined {
  const place = remotePlace(remote);
  // A drive of Windows looks like a host.
  return place === undefined || place.host.length === 1 ? undefined : `${place.host}/${place.path.toLowerCase()}`;
}
