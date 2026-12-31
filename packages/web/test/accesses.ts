import { TokenId } from "@loft/domain/Auth";

import type { StandInServer } from "./standInServer.ts";

/** A program outside, as the page of how to sign in has it. */
export const T3 = {
  id: TokenId.make("5b0c0000-0000-4000-8000-000000000003"),
  name: "Loft t3",
  limits: [{ level: "colleague", reach: { _tag: "Everywhere" } }],
  leadsTo: null,
  createdAt: 1,
  usedAt: null,
  expiresAt: null,
};

/** Has the server know that one access, and all else that the page asks for. */
export function answerAccesses(server: StandInServer, access: object = T3): void {
  server.files.set("/api/auth/tokens", JSON.stringify([access]));
  server.files.set("/api/auth/passkeys", "[]");
  server.files.set("/api/auth/sessions", "[]");
  server.answer("secrets.serverKey", () => ({
    path: "/data/secrets.key",
    file: "same",
    writtenAt: null,
    answersTls: false,
    pin: null,
    seals: [],
  }));
}
