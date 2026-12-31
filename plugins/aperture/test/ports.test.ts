import { expect, it } from "vite-plus/test";

import { readAddress, writeAddress } from "../src/Port.ts";
import { outBy, upstreamOf, wayOf, withoutOurs, withOurs as withAll } from "../src/server/routing.ts";

const written = (text: string) => {
  const parts = readAddress(text);
  return parts === undefined ? undefined : writeAddress(parts);
};

it("takes an address however it is written, and keeps it in one way", () => {
  const cases = {
    "https://App.Example.com/": "https://app.example.com",
    " app.test:8080 ": "app.test:8080",
    "*.app.example.com": "*.app.example.com",
    "http://studio": "http://studio",
    "https://app.example.com/login": undefined,
    "ftp://app.example.com": undefined,
    "a.*.example.com": undefined,
    "10.0.0.5:80": undefined,
    "app.test:70000": undefined,
    "*": undefined,
    "": undefined,
  };
  expect(Object.fromEntries(Object.keys(cases).map((text) => [text, written(text)]))).toEqual(cases);
});

type Rules = Parameters<typeof wayOf>[0];
const withOurs = (rules: Rules, all: Parameters<typeof withAll>[1], out: Rules = []) =>
  withAll({ rules }, all, { rules: out }).rules;
const said = (rules: Rules, url: string) => {
  const way = wayOf(rules, new URL(url));
  return way._tag === "Port" ? (way.to ?? "its own") : way._tag;
};
const led = (address: string) => ({ address, environment: "studio", port: 5173 });

it("leads each address through the tunnel to its port, a name by itself before all below another", () => {
  const rules = withOurs([], [led("*.example.com"), led("https://app.example.com"), led("app.test:8080")]);
  const to = "studio.localhost:5173";
  expect(rules.slice(0, 4)).toEqual([
    { match: "app.example.com:443", via: "local", to, tls: true },
    { match: "app.test:8080", via: "local", to },
    { match: "*.example.com:443", via: "local", to, tls: true },
    { match: "*.example.com:80", via: "local", to },
  ]);
  expect(rules.slice(4).map(({ match, via }) => `${match} ${via}`)).toEqual([
    "localhost local",
    "*.localhost local",
    "127.0.0.0/8 local",
    "::1 local",
  ]);
});

it("changes nothing of what somebody else has set, however often it is asked", () => {
  const theirs = [
    { match: "*.corp", via: "refuse" },
    { match: "localhost:3000", via: "local" },
    { match: "*", via: "exit" },
  ];
  const once = withOurs(theirs, [led("app.test")]);
  expect(withOurs(once, [led("app.test")])).toEqual(once);
  expect(withOurs(once, []).slice(-3)).toEqual(theirs);
  expect(withoutOurs({ rules: once })).toEqual({ rules: theirs });
});

it("sends sites another way behind the ports, and takes only its own ways away again", () => {
  const exit = { url: "socks5://exit.example:1080" };
  const theirs = { rules: [{ match: "*", via: "exit" }], upstreams: { exit } };
  const office = upstreamOf("office");
  const out = {
    rules: [outBy("*.corp.example.com"), outBy("*", office)],
    upstreams: { [office]: { url: "http://mira:tide@office.example:3128" } },
  };
  const both = withAll(theirs, [led("app.corp.example.com")], out);
  expect(both.rules.map(({ match, via }) => `${match} ${via}`)).toEqual([
    "app.corp.example.com:443 local",
    "app.corp.example.com:80 local",
    "localhost local",
    "*.localhost local",
    "127.0.0.0/8 local",
    "::1 local",
    "*.corp.example.com local",
    `* ${office}`,
    "* exit",
  ]);
  expect(both.upstreams).toEqual({ exit, ...out.upstreams });
  expect(withAll(both, [led("app.corp.example.com")], out)).toEqual(both);
  expect(withoutOurs(both)).toEqual(theirs);
  const cases = {
    // The browser looks at the certificate of a site, whatever way it takes.
    "https://wiki.corp.example.com/": "Site",
    "https://example.org/": "Site",
    // Where such a name leads in another network, nobody knows here.
    "http://wiki.corp.example.com/": "Elsewhere",
    "http://example.org/": "Elsewhere",
    "http://app.corp.example.com/": "studio.localhost:5173",
    "http://localhost:3000/": "its own",
  };
  expect(Object.fromEntries(Object.keys(cases).map((url) => [url, said(both.rules, url)]))).toEqual(cases);
});

it("knows a site from what stands in its place", () => {
  const ours = withOurs(
    [
      { match: "answered.example.com", via: "local", to: "10.0.0.5:3000", tls: true },
      { match: "*.corp.example.com", via: "office" },
      { match: "10.0.0.0/8", via: "local" },
      { match: "plain.example.com", via: "direct" },
      { match: "*", via: "office" },
    ],
    [led("https://shop.example.com"), led("*.app.example.com"), led("dev.example.com:8080")],
  );
  const cases = {
    "https://shop.example.com/login": "studio.localhost:5173",
    "https://SHOP.example.com./": "studio.localhost:5173",
    "https://shop.example.com:8443/": "Site",
    "https://a.b.app.example.com/": "studio.localhost:5173",
    "http://a.app.example.com/": "studio.localhost:5173",
    "https://app.example.com/": "Site",
    "http://dev.example.com:8080/": "studio.localhost:5173",
    "http://localhost:3000/": "its own",
    "http://studio.localhost/": "its own",
    "http://127.0.0.1:3000/": "its own",
    // A name is no address, whatever it begins with.
    "https://127.example.com/": "Site",
    "http://127.example.com/": "Elsewhere",
    // Aperture answers in the place of the one, and only takes another way to the other.
    "https://answered.example.com/": "Elsewhere",
    "https://wiki.corp.example.com/": "Site",
    "http://wiki.corp.example.com/": "Elsewhere",
    "http://10.1.2.3/": "Elsewhere",
    "http://plain.example.com/": "Site",
    "http://example.org/": "Elsewhere",
    "https://example.org/": "Site",
    "file:///etc/passwd": "Elsewhere",
  };
  expect(Object.fromEntries(Object.keys(cases).map((url) => [url, said(ours, url)]))).toEqual(cases);
  // Without any rule, a page means the machine that the browser runs on.
  expect(["http://localhost:3000/", "http://[::1]/", "http://example.org/"].map((url) => said([], url))).toEqual([
    "Elsewhere",
    "Elsewhere",
    "Site",
  ]);
});
