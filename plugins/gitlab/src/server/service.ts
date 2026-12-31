import type { SignInService } from "@loft/plugin/server/SignInService";

import { FORGE } from "./adapter.ts";

const who = { at: "/api/v4/user", field: "username" };

/** GitLab, also with a server of one's own. */
export const gitlabService: SignInService = {
  id: FORGE.service,
  name: FORGE.name,
  address: FORGE.address,
  isElsewhere: true,
  methods: [
    {
      _tag: "OAuth",
      id: "oauth",
      name: "On its page",
      hint: "It is the “Redirect URI” of an application, which needs the scope “api”, and has a secret only if it is “Confidential”.",
      who,
      authorize: "/oauth/authorize",
      token: "/oauth/token",
      scopes: ["api"],
      pkce: true,
      rotates: true,
      client: { page: "/-/user_settings/applications", secretIn: "post", needsSecret: false },
    },
    {
      _tag: "Token",
      id: "token",
      name: "With a token",
      hint: "It needs the scope “api”.",
      who,
      page: "/-/user_settings/personal_access_tokens?name=Loft&scopes=api",
    },
  ],
};
