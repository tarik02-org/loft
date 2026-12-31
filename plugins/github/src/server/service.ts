import type { SignInService } from "@loft/plugin/server/SignInService";

import { apiOf, FORGE } from "./adapter.ts";

const who = { at: (address: string) => `${apiOf(address)}/user`, field: "login" };

/** GitHub, also with a server of one's own. A GitHub App does as well as an OAuth App: its tokens end, and rotate. */
export const githubService: SignInService = {
  id: FORGE.service,
  name: FORGE.name,
  address: FORGE.address,
  isElsewhere: true,
  methods: [
    {
      _tag: "OAuth",
      id: "oauth",
      name: "On its page",
      hint: "It is the “Authorization callback URL” of an OAuth App. Then make a client secret.",
      who,
      authorize: "/login/oauth/authorize",
      token: "/login/oauth/access_token",
      scopes: ["repo", "read:org"],
      pkce: true,
      rotates: true,
      client: { page: "/settings/applications/new", secretIn: "post", needsSecret: true },
    },
    {
      _tag: "Token",
      id: "token",
      name: "With a token",
      hint: "Let it read and write contents, issues and pull requests, and read actions, checks and commit statuses. To run workflows it also writes actions, and to make repositories, administration.",
      who,
      page: "/settings/personal-access-tokens/new",
    },
  ],
};
