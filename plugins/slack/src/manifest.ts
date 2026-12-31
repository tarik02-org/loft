import * as JsonText from "@loft/utils/JsonText";
import * as UrlPath from "@loft/utils/UrlPath";

/**
 * What the bot cannot do without, and why.
 *
 * - `app_mentions:read`, `im:history`: to hear who speaks of it, and who writes to it.
 * - `channels:history`, `groups:history`: to hear an answer in a thread that it is a part of already, where nobody speaks
 *   of it any more, and to read what was said there before. Only of channels that somebody has let it into.
 * - `channels:read`, `groups:read`: what these channels are called.
 * - `im:read`: whose a direct chat is, as only its two may see what is said there.
 * - `files:read`, `files:write`: files that somebody sends along, and answers that are too long for messages.
 * - `users:read`: who somebody is, a member or a guest, by Slack's own word.
 * - `chat:write`: to answer.
 */
export const SCOPES = [
  "app_mentions:read",
  "channels:history",
  "channels:read",
  "chat:write",
  "files:read",
  "files:write",
  "groups:history",
  "groups:read",
  "im:history",
  "im:read",
  "users:read",
] as const;

/**
 * What the bot does with more, and goes on without: an app from before does not have these. They are for reactions on
 * messages, to hear them and to give some.
 */
export const LATER_SCOPES = ["reactions:read", "reactions:write"] as const;

/**
 * Of direct chats, also those of several people. Whoever signs in on Slack's page can leave them out, and Loft reads
 * none of them before the person has said so there.
 */
export const DIRECT_SCOPES = [
  "im:history",
  "im:read",
  "mpim:history",
  "mpim:read",
  "search:read.im",
  "search:read.mpim",
] as const;

/**
 * What Loft may do as the person, and only with a token of theirs: the bot has none of it.
 *
 * - `search:read.…`: to search. Each kind of place is one of its own.
 * - `channels:history`, `groups:history`: to read a thread or a channel.
 * - `channels:read`, `groups:read`, `users:read`: what places and people are called.
 * - `chat:write`, `im:write`: to send what they have agreed to, also to somebody they had no chat with.
 */
export const USER_SCOPES = [
  "channels:history",
  "channels:read",
  "chat:write",
  "groups:history",
  "groups:read",
  "im:write",
  "search:read.private",
  "search:read.public",
  "users:read",
  ...DIRECT_SCOPES,
] as const;

const EVENTS = [
  "app_mention",
  "message.channels",
  "message.groups",
  "message.im",
  "reaction_added",
  "reaction_removed",
] as const;

/** Slack takes no address without `https` to come back to. Then a token is copied. */
const backTo = (address: string) => (address.startsWith("https://") ? { redirect_urls: [address] } : {});

/** What Loft does as the person, whether a bot is in it or not. */
const asPerson = (back: string) => ({
  ...backTo(back),
  scopes: { user: USER_SCOPES, user_optional: DIRECT_SCOPES },
});
const NOWHERE_ELSE = { org_deploy_enabled: false, token_rotation_enabled: false };

/** An app without a bot, only for what is done as the person. */
export const personManifestFor = (back: string) => ({
  display_information: { name: "Loft", description: "Your agents read Slack as you, and write what you agree to" },
  oauth_config: asPerson(back),
  settings: { ...NOWHERE_ELSE, socket_mode_enabled: false },
});

/**
 * What Slack makes the app from. It does not say `agent_view`, which Slack lets nobody take back, and which only the
 * button to stop and another look of direct chats need. `back` is where somebody comes back to
 * who signs in on its page.
 */
export const manifestFor = (
  hears: { readonly way: "socket" } | { readonly way: "webhook"; readonly address: string },
  back: string,
) => ({
  display_information: { name: "Loft", description: "Talk to your agents from Slack" },
  features: {
    app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
    bot_user: { display_name: "Loft", always_online: false },
  },
  oauth_config: {
    ...asPerson(back),
    scopes: { bot: [...SCOPES, ...LATER_SCOPES], ...asPerson(back).scopes },
  },
  settings: {
    event_subscriptions: {
      ...(hears.way === "webhook" ? { request_url: hears.address } : {}),
      bot_events: EVENTS,
    },
    interactivity: { is_enabled: true, ...(hears.way === "webhook" ? { request_url: hears.address } : {}) },
    ...NOWHERE_ELSE,
    socket_mode_enabled: hears.way === "socket",
  },
});

/** Slack's page for a new app, with all of it filled in. */
export const newAppAt = (manifest: object): string =>
  UrlPath.make`https://api.slack.com/apps?new_app=1&manifest_json=${JsonText.of(manifest)}`;
