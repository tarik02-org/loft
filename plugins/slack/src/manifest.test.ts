import { expect, it } from "vite-plus/test";

import { manifestFor, newAppAt, personManifestFor } from "./manifest.ts";

const ADDRESS = "https://loft.example/api/hooks/slack/1";
const BACK = "https://loft.example/api/connections/callback";

it("asks Slack for nothing that cannot be taken back", () => {
  for (const manifest of [
    manifestFor({ way: "socket" }, BACK),
    manifestFor({ way: "webhook", address: ADDRESS }, BACK),
  ]) {
    expect(JSON.stringify(manifest)).not.toMatch(/agent_view|assistant/);
    // Slack takes no longer ones.
    expect(manifest.display_information.name.length).toBeLessThanOrEqual(35);
    expect(manifest.display_information.description.length).toBeLessThanOrEqual(140);
  }
});

it("has Slack send to the address only where Loft does not open the connection itself", () => {
  const socket = manifestFor({ way: "socket" }, BACK).settings;
  expect(socket.socket_mode_enabled).toBe(true);
  expect(JSON.stringify(socket)).not.toContain("request_url");
  expect(manifestFor({ way: "webhook", address: ADDRESS }, BACK).settings).toMatchObject({
    socket_mode_enabled: false,
    event_subscriptions: { request_url: ADDRESS },
    interactivity: { is_enabled: true, request_url: ADDRESS },
  });
});

it("is all in the address of Slack's page for a new app", () => {
  const page = new URL(newAppAt(manifestFor({ way: "webhook", address: ADDRESS }, BACK)));
  expect([page.origin, page.pathname, page.searchParams.get("new_app")]).toEqual([
    "https://api.slack.com",
    "/apps",
    "1",
  ]);
  expect(JSON.parse(page.searchParams.get("manifest_json") ?? "")).toEqual(
    manifestFor({ way: "webhook", address: ADDRESS }, BACK),
  );
});

it("asks for what is done as the person apart from what the bot does, and lets them leave out direct chats", () => {
  const { scopes, ...rest } = manifestFor({ way: "socket" }, BACK).oauth_config;
  expect(rest).toEqual({ redirect_urls: [BACK] });
  const search = [...scopes.bot, ...scopes.user].filter((scope) => scope.startsWith("search:"));
  expect(scopes.user).toEqual(expect.arrayContaining(search));
  // All that opens a direct chat for reading, as Slack names it.
  const direct = scopes.user.filter((scope) => /^m?p?im:(?:history|read)$|\.m?p?im$/.test(scope));
  expect(direct.toSorted()).toEqual([...scopes.user_optional].toSorted());
  // Each of these is once among them: Slack takes no list with the same twice.
  for (const all of [scopes.bot, scopes.user]) {
    expect(new Set(all).size).toBe(all.length);
  }
});

it("names no address to come back to where Slack would not take it", () => {
  expect(
    manifestFor({ way: "socket" }, "http://loft.local:4400/api/connections/callback").oauth_config,
  ).not.toHaveProperty("redirect_urls");
});

it("asks for no bot where Loft only reads and writes as the person", () => {
  const { oauth_config: config, ...rest } = personManifestFor(BACK);
  expect(config).toEqual({
    redirect_urls: [BACK],
    scopes: {
      user: manifestFor({ way: "socket" }, BACK).oauth_config.scopes.user,
      user_optional: manifestFor({ way: "socket" }, BACK).oauth_config.scopes.user_optional,
    },
  });
  expect(JSON.stringify(rest)).not.toMatch(/bot/);
});
