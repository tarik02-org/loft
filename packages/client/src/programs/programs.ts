const HERE = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** Who gets what goes to an address, in words that cannot be taken for another place. */
export function leadsTo(address: string): { readonly place: string; readonly kind: "here" | "site" | "app" } {
  const { protocol, host, hostname } = new URL(address);
  if (protocol !== "https:" && protocol !== "http:") {
    // Whatever stands behind it is the app's: `cursor://localhost/` leads to no computer.
    return { place: `an app on this computer that opens ${protocol} links`, kind: "app" };
  }
  return HERE.has(hostname)
    ? { place: "a program on the computer that this browser is on", kind: "here" }
    : // A name in other letters is as it is sent, `xn--…`, and not as it looks.
      { place: host, kind: "site" };
}
