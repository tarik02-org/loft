import { expect, it } from "vite-plus/test";

import { Server } from "./address.ts";
import { questionBefore } from "./leaving.ts";

const SERVER = Server.make("https://loft.example.com");

it("asks before the app goes that is not ready to, and lets every other page go", () => {
  expect(questionBefore(`${SERVER}/threads/1`, SERVER)).toMatchObject({ leave: "Leave", stay: "Stay" });
  expect(questionBefore(`${SERVER}/api/attachments/1`, SERVER)).toBeUndefined();
  // The page of a service to sign in on could else keep its window for good.
  expect(questionBefore("https://github.com/login", SERVER)).toBeUndefined();
  expect(questionBefore(`${SERVER}.evil.example/`, SERVER)).toBeUndefined();
  expect(questionBefore("", SERVER)).toBeUndefined();
});
