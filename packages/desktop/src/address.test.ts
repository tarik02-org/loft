import { describe, expect, it } from "vite-plus/test";

import { isServer, readAddress } from "./address.ts";

const server = (origin: string, isPlain = false) => ({ _tag: "Server", origin, isPlain });

describe("the address of a server", () => {
  it.each([
    ["loft.example.com", "https://loft.example.com"],
    ["  Loft.Example.com/threads/1?a=b#c ", "https://loft.example.com"],
    ["loft.example.com:8443", "https://loft.example.com:8443"],
    ["loft.example.com:80", "https://loft.example.com:80"],
    ["https://loft.example.com:443/", "https://loft.example.com"],
    ["https://192.168.1.5", "https://192.168.1.5"],
    ["nas", "https://nas"],
  ])("%s is encrypted", (written, origin) => {
    expect(readAddress(written)).toEqual(server(origin));
  });

  it.each([
    ["localhost:4400", "http://localhost:4400"],
    ["127.0.0.1:4400", "http://127.0.0.1:4400"],
    ["http://[::1]:4400", "http://[::1]:4400"],
    ["http://loft.localhost", "http://loft.localhost"],
  ])("%s is this machine", (written, origin) => {
    expect(readAddress(written)).toEqual(server(origin));
  });

  it.each([
    ["192.168.1.5:4400", "http://192.168.1.5:4400"],
    ["10.0.0.1", "http://10.0.0.1"],
    ["172.31.0.1", "http://172.31.0.1"],
    ["100.100.1.2:4400", "http://100.100.1.2:4400"],
    ["http://[fd00::1]:4400", "http://[fd00::1]:4400"],
    ["http://169.254.1.2", "http://169.254.1.2"],
    ["http://[fe80::1]", "http://[fe80::1]"],
    ["http://nas:4400", "http://nas:4400"],
    ["http://loft.local", "http://loft.local"],
    ["http://loft.home.arpa", "http://loft.home.arpa"],
  ])("%s is of a private network, and plain", (written, origin) => {
    expect(readAddress(written)).toEqual(server(origin, true));
  });

  it.each([
    ["http://loft.example.com", "https://loft.example.com"],
    ["http://loft.example.com:4400/x", "https://loft.example.com:4400"],
    ["http://8.8.8.8", "https://8.8.8.8"],
    ["http://172.32.0.1", "https://172.32.0.1"],
    ["http://100.128.0.1", "https://100.128.0.1"],
    ["http://[2001:db8::1]", "https://[2001:db8::1]"],
    // Tunnels to a private address go over the internet.
    ["http://[2002:a00:1::]", "https://[2002:a00:1::]"],
    ["http://[64:ff9b::a00:1]", "https://[64:ff9b::a00:1]"],
    ["http://10.example.com", "https://10.example.com"],
    // Names that only look like addresses of a private network.
    ["http://127.0.0.1.example.com", "https://127.0.0.1.example.com"],
    ["http://192.168.1.5.example.com", "https://192.168.1.5.example.com"],
    ["http://localhost.example.com", "https://localhost.example.com"],
    ["http://notlocalhost.com", "https://notlocalhost.com"],
  ])("%s would be in the open", (written, secure) => {
    expect(readAddress(written)).toEqual({ _tag: "Exposed", secure });
  });

  it.each(["", "   ", "two words", "ftp://example.com", "file:///etc/passwd", "https://me:secret@example.com"])(
    "%j is none",
    (written) => {
      expect(readAddress(written)).toEqual({ _tag: "Unreadable" });
    },
  );

  it("is kept and passed on as an origin alone", () => {
    expect(isServer("https://loft.example.com")).toBe(true);
    expect(isServer("http://localhost:4400")).toBe(true);
    for (const other of [
      "https://loft.example.com/",
      "loft.example.com",
      "http://loft.example.com",
      "file:///etc/passwd",
    ]) {
      expect(isServer(other)).toBe(false);
    }
  });
});
