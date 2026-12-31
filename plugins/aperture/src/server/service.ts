import type { SignInService } from "@loft/plugin/server/SignInService";

import { SERVICE } from "../Browser.ts";

/** An Aperture server. There is no public one: each is somebody's own. */
export const apertureService: SignInService = {
  id: SERVICE,
  name: "Aperture",
  address: "https://aperture.example.com",
  isElsewhere: true,
  methods: [
    {
      _tag: "Token",
      id: "token",
      name: "With a token",
      hint: "An API token with the scope “sessions:write”, and no other. Best is one of a service account that an admin makes for Loft: it sees only its own sessions, and those of workspaces that it is let into.",
      who: { at: "/api/control/account", field: "data.name" },
      page: "/-/account/tokens",
    },
  ],
};
