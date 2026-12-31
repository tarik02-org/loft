import type { SignInService } from "@loft/plugin/server/SignInService";

import { FORGE } from "./forge.ts";
import { API_TOKEN } from "./rights.ts";

/** Where Atlassian is: people sign in at one address, and apps reach all sites of Cloud through another. */
export interface Atlassian {
  readonly auth: string;
  readonly api: string;
}
export const ATLASSIAN: Atlassian = { auth: "https://auth.atlassian.com", api: "https://api.atlassian.com" };

/** Atlassian Cloud, where one sign-in opens several sites, with Jira, Confluence or both, and Jira Data Center. */
export const atlassianServiceAt = ({ auth, api }: Atlassian): SignInService => ({
  id: FORGE.service,
  name: "Atlassian",
  address: FORGE.address,
  isElsewhere: true,
  methods: [
    {
      _tag: "OAuth",
      id: "oauth",
      name: "On its page",
      hint: "Create an “OAuth 2.0 integration”: with an account-level grant one sign-in opens all your sites, with a resource-level one each site takes its own. Enter the address under Authorization, and under Permissions add the User identity API with read:me, and the Jira API with read:jira-work, write:jira-work and read:jira-user. For Confluence too, add the Confluence API as well: that can wait until you want it.",
      address: auth,
      who: { at: `${api}/me`, field: "email" },
      authorize: "/authorize",
      token: "/oauth/token",
      // What the plugin does, who signed in, and tokens that can be renewed.
      scopes: ["read:jira-work", "write:jira-work", "read:jira-user", "read:me", "offline_access"],
      pkce: true,
      authorizeParams: { audience: "api.atlassian.com", prompt: "consent" },
      opens: { at: `${api}/oauth/token/accessible-resources`, field: "url" },
      rotates: true,
      client: { page: "https://developer.atlassian.com/console/myapps/", secretIn: "post", needsSecret: true },
    },
    {
      _tag: "Login",
      id: API_TOKEN,
      name: "With an API token",
      hint: "Take one without scopes: those with scopes do not work at the address of a site.",
      username: "Email address",
      who: {
        at: (address) => `${address}/rest/api/3/myself`,
        field: "emailAddress",
        otherwise: { at: (address) => `${address}/wiki/rest/api/user/current`, field: "email" },
      },
      page: "https://id.atlassian.com/manage-profile/security/api-tokens",
    },
    {
      _tag: "Token",
      id: "data-center",
      name: "Data Center",
      hint: "Write the address of your own Jira, and make a personal access token in your profile there.",
      who: { at: (address) => `${address}/rest/api/2/myself`, field: "name" },
      page: "/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens",
    },
  ],
});
