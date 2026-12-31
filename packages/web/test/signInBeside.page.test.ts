import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";

import { openSignIn } from "@loft/client/connection/signingIn";
import { MethodId, ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const PAGE = "https://id.example/authorize?state=s";
const ann = {
  ref: CredentialRef.make("loft/ann"),
  service: ServiceId.make("forge"),
  address: "https://forge.example",
  method: MethodId.make("page"),
  login: "ann",
  problem: null,
  app: null,
  lacks: [],
};
let isSignedIn = false;
const app = await openApp(["Tidewatch"], (server) => {
  server.answer("connections.list", () => ({ services: [], apps: [], connections: isSignedIn ? [ann] : [] }));
  server.files.set("/api/connections/sign-in/finish", JSON.stringify({ end: "done", connection: ann.ref }));
});
const link = () => document.querySelector("[role=dialog] a[target=_blank]");
const field = () => document.querySelector<HTMLInputElement>("[role=dialog] input[name=address]");
/** Anywhere, as it lies over the page. */
const says = (text: string) => app.until(`“${text}”`, () => document.body.textContent.includes(text));
const goOn = (address: string) => {
  flushSync(() => {
    const there = field();
    if (there !== null) {
      typeInto(there, address);
      there.form?.requestSubmit();
    }
  });
};

it("goes on with the address of a page beside the app, without loading the app anew", async () => {
  await app.open("Tidewatch");
  expect(link()).toBeNull();
  flushSync(() => {
    openSignIn.setState({ now: { kind: "service", page: PAGE, leadsBack: false } });
  });
  await app.until("the way to the page", () => link()?.getAttribute("href") === PAGE);
  // That of the page itself, copied too early.
  goOn(PAGE);
  await says("This isn't the address you end up at after signing in");
  expect(field()?.value).toBe(PAGE);
  isSignedIn = true;
  goOn("https://loft.example/api/connections/callback?code=c&state=s");
  await app.until("the end of it", () => link() === null);
  await says("Signed in as ann on forge.example");
  expect(window.location.pathname).toBe("/threads/Tidewatch");
});

it("says how signing in to a server went over the page, which has nothing more in it", async () => {
  window.history.pushState(null, "", "/?settings=mcp&mcp=tracker&signIn=done");
  await says("Signed in to tracker");
  await app.until("the settings", () => document.querySelector("[role=dialog] [data-anchor=settings]") !== null);
  expect(document.querySelector("[data-anchor=settings]")?.textContent).not.toContain("Signed in to tracker");
});
