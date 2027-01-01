import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { answering, reply } from "../testing/answering.ts";
import { pictureFrom } from "./adapting.ts";
import { sendPicture } from "./uploading.ts";

const PLACE = "https://git.example/pictures/map.png";
const STORAGE = "https://storage.example/map.png";

const pictureWith = (status: number) => {
  const { http } = answering({
    answers: {
      "GET git.example/pictures/map.png": reply(status, "", { location: STORAGE }),
      "GET storage.example/map.png": "a map",
    },
    missing: {},
  });
  return pictureFrom({ http, name: "Git", range: undefined, places: [HttpClientRequest.get(PLACE)] }).pipe(
    Effect.flatMap(({ text }) => text),
    Effect.catchTag("ForgeProblem", ({ reason }) => Effect.succeed(reason._tag)),
  );
};

it.effect("goes to where a host sends whoever asks for a picture, and says what else is the matter", () =>
  Effect.gen(function* () {
    for (const status of [301, 302, 303, 307, 308]) {
      expect(yield* pictureWith(status)).toBe("a map");
    }
    expect(yield* pictureWith(206)).toBe("");
    expect(yield* pictureWith(404)).toBe("Missing");
    expect(yield* pictureWith(403)).toBe("Forbidden");
    expect(yield* pictureWith(300)).toBe("Unavailable");
    expect(yield* pictureWith(503)).toBe("Unavailable");
  }),
);

const sentWith = (status: number, body: unknown) => {
  const { http } = answering({ answers: { "POST git.example/uploads": reply(status, body) }, missing: {} });
  const request = HttpClientRequest.post("https://git.example/uploads");
  const picture = { name: "map.png", type: "image/png", bytes: new Uint8Array(2048) } as const;
  return sendPicture({ http, name: "Git", request, picture }).pipe(
    Effect.map((response) => response.status),
    Effect.catchTag("ForgeProblem", ({ reason, detail }) => Effect.succeed(`${reason._tag}: ${detail}`)),
  );
};

it.effect("says why a host took no picture, in its own words where it has some", () =>
  Effect.gen(function* () {
    expect(yield* sentWith(201, {})).toBe(201);
    expect(yield* sentWith(302, "")).toBe(302);
    for (const status of [400, 422]) {
      expect(yield* sentWith(status, { message: "It is no picture" })).toBe("Refused: Git refused: It is no picture");
    }
    expect(yield* sentWith(400, "<html>")).toBe("Refused: Git refused: status 400");
    expect(yield* sentWith(413, "")).toContain("takes no picture as large as map.png");
    expect(yield* sentWith(401, "")).toContain("SignIn");
  }),
);
