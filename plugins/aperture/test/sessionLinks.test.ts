import { expect, it } from "vite-plus/test";

import { ServerId } from "../src/Browser.ts";
import { addressOfSession, isAtAperture, sessionAtAddress } from "../src/client/sessionLinks.ts";
import { idOfSession, sessionOfMention } from "../src/mention.ts";

const HOME = { id: ServerId.make("home"), address: "https://aperture.example.com" };
const BELOW = { id: ServerId.make("below"), address: "https://tools.example.com/aperture" };
const ID = "01KDPA4T8Q";
const of = (address: string) => {
  const found = sessionAtAddress(address, [HOME, BELOW]);
  return found === undefined ? undefined : idOfSession(found);
};

it("knows a session of an Aperture that is connected, by both of its addresses", () => {
  expect(of(`https://aperture.example.com/-/sessions/${ID}`)).toBe(`home/${ID}`);
  expect(of(`https://aperture.example.com/n/node-1/sessions/${ID}/`)).toBe(`home/${ID}`);
  expect(of(`https://tools.example.com/aperture/-/sessions/${ID}`)).toBe(`below/${ID}`);
  // Of what stands behind it only the tab is kept: the rest may let somebody in.
  expect(of(`https://aperture.example.com/n/node-1/sessions/${ID}/?token=secret&tab=3#top`)).toBe(`home/${ID}/3`);
});

it("leaves everything else to the browser", () => {
  for (const address of [
    "https://aperture.example.com/-/sessions",
    "https://aperture.example.com/-/sessions/new-1",
    "https://aperture.example.com/-/snapshots/1",
    `https://aperture.example.com/n/node-1/sessions/${ID}/files/a.png`,
    `https://other.example.com/-/sessions/${ID}`,
    `http://aperture.example.com/-/sessions/${ID}`,
    `https://tools.example.com/-/sessions/${ID}`,
    "nothing",
  ]) {
    expect([address, of(address)]).toEqual([address, undefined]);
  }
});

it("tells the pages of an Aperture on this machine from the ports of environments", () => {
  const here = [{ id: ServerId.make("here"), address: "http://localhost:8080" }];
  expect(isAtAperture("http://localhost:8080/-/sessions", here)).toBe(true);
  expect(isAtAperture("http://localhost:5173/", here)).toBe(false);
});

it("leads back to the same", () => {
  const session = { serverId: HOME.id, sessionId: ID, tab: 3 };
  expect(sessionOfMention(idOfSession(session))).toEqual(session);
  expect(sessionOfMention("home")).toBeUndefined();
  expect(sessionAtAddress(addressOfSession(HOME, session), [HOME])).toEqual(session);
});
