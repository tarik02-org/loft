/** An address without what may be a password in it. */
export function withoutPassword(remote: string): string {
  const url = URL.parse(remote);
  if (url === null || (url.username === "" && url.password === "") || url.protocol === "ssh:") {
    return remote;
  }
  url.username = "";
  url.password = "";
  return url.href;
}
