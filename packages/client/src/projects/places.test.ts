import { ProjectId } from "@loft/domain/Project";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { nextPlaces, placesOf } from "#/projects/places.ts";
import { treesOf } from "#/projects/threadList.ts";
import type { Places } from "#/projects/threadList.ts";

const one = ProjectId.make("one");
const NOBODY = { here: new Set<ProjectId>(), isAtList: false };
const IN_IT = { here: new Set([one]), isAtList: false };
const AT_LIST = { here: new Set<ProjectId>(), isAtList: true };
const at = (place: Places[ProjectId] | undefined): Places => (place === undefined ? {} : { [one]: place });

it("has all where it belongs as the list comes up, whoever is there", () => {
  expect(nextPlaces(undefined, at("away"), { ...IN_IT, isAtList: true })).toEqual(at("away"));
});

it.each(["told", "low", "away", undefined] as const)("takes one to %s once nobody is at it", (belongs) => {
  for (const was of ["told", "low", "away", undefined] as const) {
    expect(nextPlaces(at(was), at(belongs), NOBODY)).toEqual(at(belongs));
  }
});

it("moves nothing under the pointer, but has back at once what somebody reopens", () => {
  expect(nextPlaces(at(undefined), at("low"), AT_LIST)).toEqual({});
  expect(nextPlaces(at("told"), at("low"), AT_LIST)).toEqual(at("told"));
  expect(nextPlaces(at("low"), at("away"), AT_LIST)).toEqual(at("low"));
  expect(nextPlaces(at("low"), at(undefined), AT_LIST)).toEqual(at("low"));
  expect(nextPlaces(at("away"), at(undefined), AT_LIST)).toEqual({});
});

it("says of the one that a person is in what becomes of it, and leaves it where it is", () => {
  expect(nextPlaces(at(undefined), at("low"), IN_IT)).toEqual(at("told"));
  expect(nextPlaces(at(undefined), at("away"), IN_IT)).toEqual(at("told"));
  expect(nextPlaces(at("low"), at("away"), IN_IT)).toEqual(at("low"));
  // They have written there.
  expect(nextPlaces(at("low"), at(undefined), IN_IT)).toEqual({});
});

it("knows where threads belong as well as projects", () => {
  const NOW = 1_000_000_000;
  const [merged, begun] = [ThreadId.make("merged"), ThreadId.make("begun")];
  const { open } = treesOf(
    {
      zones: [],
      settings: {},
      projects: [projectOf("one", { touchedAt: NOW })],
      threads: [merged, begun].map((id) => threadOf(id, { projectId: one, updatedAt: NOW })),
      older: [],
      requests: [],
      subscriptions: [],
      waits: [],
      outcomes: [{ _tag: "Done", projectId: one, threadId: merged, at: NOW, because: "#1 merged" }],
    },
    NOW,
  );
  expect(placesOf(open)).toEqual({ merged: "low" });
});
