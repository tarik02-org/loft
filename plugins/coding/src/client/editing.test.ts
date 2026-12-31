import { expect, it } from "vite-plus/test";

import { changeOf, followed } from "./editing.ts";

const was = { title: "Tides", body: "High\nlow" };

it("takes what others wrote where the person has left it as it was, and else leaves both to them", () => {
  const edit = { title: "Tides", body: "Mine", was };
  expect(followed(edit, { title: "Tides of May", body: "High\r\nlow" })).toEqual({
    edit: { title: "Tides of May", body: "Mine", was: { title: "Tides of May", body: "High\r\nlow" } },
    contested: [],
  });
  const both = followed(edit, { title: "Tides", body: "Theirs" });
  expect(both.contested).toEqual(["body"]);
  // Nothing of it is lost, and the host would refuse it until the person has said which one it is to be.
  expect(both.edit).toEqual(edit);
  expect(followed(edit, { title: "Tides", body: "Mine" }).contested).toEqual([]);
});

it("sends only what is another text, with what that was", () => {
  expect(changeOf({ title: " Ebb ", body: "High\r\nlow", was })).toEqual({
    change: { title: "Ebb" },
    was: { title: "Tides" },
  });
  expect(changeOf({ ...was, was })).toBeUndefined();
});
