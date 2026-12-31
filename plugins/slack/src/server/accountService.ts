import type { SignInService } from "@loft/plugin/server/SignInService";

import { SERVICE } from "../Account.ts";
import { USER_SCOPES } from "../manifest.ts";

/** Slack says so with the address of the workspace: somebody may be called the same in several, and has one account in each. */
const who = { at: "/api/auth.test", field: "url" };

/** The person in a workspace, by the app that the bot is of too. */
export const slackServiceAt = (address: string): SignInService => ({
  id: SERVICE,
  name: "Slack",
  address: address.replace(/\/$/, ""),
  isElsewhere: false,
  methods: [
    {
      _tag: "Token",
      id: "token",
      name: "With a token",
      hint: "“User OAuth Token” of your app in Slack, under OAuth & Permissions, once it is installed. It begins with xoxp-.",
      who,
      page: "https://api.slack.com/apps",
    },
    {
      _tag: "OAuth",
      id: "oauth",
      name: "On its page",
      hint: "Your app in Slack needs the address below under OAuth & Permissions. Its manifest has it already where Loft is reached by https. The client ID and the secret are under Basic Information.",
      who,
      authorize: "/oauth/v2_user/authorize",
      token: "/api/oauth.v2.user.access",
      scopes: USER_SCOPES,
      pkce: true,
      rotates: false,
      client: { page: "https://api.slack.com/apps", secretIn: "basic", needsSecret: true },
    },
  ],
});
