import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ipcMain } from "electron";
import type { IpcMainEvent, IpcMainInvokeEvent } from "electron";

import { asks } from "../channels.ts";
import type { Sender } from "../hearing.ts";
import { ElectronIpc } from "./ElectronIpc.ts";
import { during, makeRunning } from "./running.ts";

/** Nothing for a page that is gone by now. */
const senderOf = ({ sender, senderFrame }: IpcMainEvent | IpcMainInvokeEvent): Sender | undefined =>
  senderFrame === null
    ? undefined
    : {
        contents: sender.id,
        origin: senderFrame.origin,
        address: senderFrame.url,
        isWholePage: senderFrame.parent === null,
      };

const hear: ElectronIpc["Service"]["hear"] = Effect.fnUntraced(function* ({ name, decode }, handle) {
  const run = yield* makeRunning();
  const listener = (event: IpcMainEvent, said: Parameters<typeof decode>[0]) => {
    const [message, sender] = [decode(said), senderOf(event)];
    if (Option.isSome(message) && sender !== undefined) {
      run(handle(message.value, sender));
    }
  };
  yield* during(
    () => ipcMain.on(name, listener),
    () => ipcMain.off(name, listener),
  );
});

const answer: ElectronIpc["Service"]["answer"] = Effect.fn("ElectronIpc.answer")(
  ({ name, decodeInput, encodeAnswer }, handle) =>
    during(
      () => {
        ipcMain.handle(asks(name), (event, said) => {
          const sender = senderOf(event);
          return Effect.runPromise(
            sender === undefined
              ? Effect.interrupt
              : decodeInput(said).pipe(
                  Effect.flatMap((input) => handle(input, sender)),
                  Effect.flatMap(encodeAnswer),
                ),
          );
        });
      },
      () => {
        ipcMain.removeHandler(asks(name));
      },
    ),
);

export const ElectronIpcLive = Layer.succeed(ElectronIpc, ElectronIpc.of({ hear, answer }));
