import * as Effect from "effect/Effect";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { sendFile } from "../src/connection/sending.ts";

/** What the page asked of the browser, and what the browser says then. */
let current: Sending | undefined;
const note = (sending: Sending) => {
  current = sending;
};
class Sending extends EventTarget {
  readonly upload = new EventTarget();
  status = 0;
  responseText = "";
  readonly did: Array<unknown> = [];
  constructor() {
    super();
    note(this);
  }
  open(method: string, path: string) {
    this.did.push(method, path);
  }
  send(body: Blob) {
    this.did.push(body.size);
  }
  abort() {
    this.did.push("stopped");
  }
  has(loaded: number, total: number) {
    this.upload.dispatchEvent(Object.assign(new Event("progress"), { loaded, total }));
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
});

const send = () => {
  vi.stubGlobal("XMLHttpRequest", Sending);
  const heard: Array<number> = [];
  const answer = Effect.runPromise(
    sendFile({
      method: "PUT",
      path: "/api/x",
      body: new Blob(["pears"]),
      onProgress: (sent) => heard.push(sent),
    }).pipe(Effect.catchTag("ConnectionLost", () => Effect.succeed("lost"))),
  );
  return { answer, heard };
};

it("sends a file from a page, says how much of it is there, and what the server answers", async () => {
  const { answer, heard } = send();
  current?.has(2, 5);
  current?.has(0, 0);
  Object.assign(current ?? {}, { status: 409, responseText: "There is one already" });
  current?.dispatchEvent(new Event("load"));
  expect(await answer).toEqual({ status: 409, says: "There is one already" });
  expect(current?.did).toEqual(["PUT", "/api/x", 5]);
  expect(heard).toEqual([0.4, 1]);
});

it("says that the connection was lost", async () => {
  const { answer } = send();
  current?.dispatchEvent(new Event("error"));
  expect(await answer).toBe("lost");
});
