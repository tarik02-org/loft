import { describe, expect, it } from "vite-plus/test";

import { Server } from "./address.ts";
import { boundsFor, pinOf, readKept, withFrameless, withoutServer, withPin, withServer, writeKept } from "./Kept.ts";

const HOME = Server.make("https://loft.example.com");
const NAS = Server.make("http://nas:4400");
const NOTHING = { servers: [], mode: "system", frameless: [], pins: [], place: null } as const;
const place = { x: 100, y: 50, width: 1000, height: 700, isMaximized: false };

describe("what the shell remembers", () => {
  it("is read as it was written", () => {
    const kept = {
      servers: [HOME, NAS],
      mode: "dark",
      frameless: [HOME],
      pins: [{ server: NAS, pin: "cGlu" }],
      place,
    } as const;
    expect(readKept(writeKept(kept))).toEqual(kept);
  });

  it("is read from before windows could be without a frame", () => {
    const before = JSON.stringify({ servers: [HOME], mode: "dark", place });
    expect(readKept(before)).toEqual({ servers: [HOME], mode: "dark", frameless: [], pins: [], place });
  });

  it("knows whose windows need no frame, until the server is forgotten or has another version", () => {
    const both = withServer(withServer(NOTHING, HOME), NAS);
    const known = withFrameless(withFrameless(both, HOME, true), HOME, true);
    expect(known.frameless).toEqual([HOME]);
    expect(withFrameless(known, HOME, false).frameless).toEqual([]);
    expect(withoutServer(known, HOME).frameless).toEqual([]);
  });

  it("knows a server by one key, until it is forgotten", () => {
    const known = withPin(withPin(withServer(NOTHING, NAS), NAS, "b25l"), NAS, "dHdv");
    expect(pinOf(known, NAS)).toBe("dHdv");
    expect(pinOf(withoutServer(known, NAS), NAS)).toBeUndefined();
  });

  it("is nothing if it cannot be trusted", () => {
    expect(readKept(undefined)).toEqual(NOTHING);
    expect(readKept('{"servers": [')).toEqual(NOTHING);
    // Nobody has agreed to an address in the open.
    const exposed = JSON.stringify({ ...NOTHING, servers: ["http://loft.example.com"] });
    expect(readKept(exposed)).toEqual(NOTHING);
  });

  it("has each server once, the last one first", () => {
    const both = withServer(withServer(NOTHING, HOME), NAS);
    expect(both.servers).toEqual([NAS, HOME]);
    expect(withServer(both, HOME).servers).toEqual([HOME, NAS]);
    expect(withoutServer(both, NAS).servers).toEqual([HOME]);
  });
});

describe("where a window goes", () => {
  const laptop = { x: 0, y: 0, width: 1512, height: 944 };
  const beside = { x: 1512, y: 0, width: 2560, height: 1440 };
  const size = { width: 1000, height: 700 };

  it("is where it was", () => {
    expect(boundsFor(place, [laptop])).toEqual({ x: 100, y: 50, ...size });
    expect(boundsFor({ ...place, x: 2000 }, [laptop, beside])).toEqual({ x: 2000, y: 50, ...size });
  });

  it("is up to the system if the screen is gone, or nobody could take hold of it", () => {
    expect(boundsFor({ ...place, x: 2000 }, [laptop])).toEqual(size);
    expect(boundsFor({ ...place, x: 1500 }, [laptop])).toEqual(size);
    expect(boundsFor({ ...place, y: -400 }, [laptop])).toEqual(size);
  });
});
