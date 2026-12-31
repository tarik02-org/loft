import { orTell } from "@loft/plugin/client/tell";
import { useStart } from "@loft/plugin/client/start";
import { Textarea } from "@loft/ui/textarea";
import * as Effect from "effect/Effect";
import type { ClipboardEvent, ComponentProps, DragEvent } from "react";

import { usePutPicture } from "../client/coding.ts";
import type { ItemRef } from "../contract/Forge.ts";

const ADDRESS = /^https?:\/\/\S+$/;

const picturesIn = (data: DataTransfer) => [...data.files].filter(({ type }) => type.startsWith("image/"));

interface MarkdownFieldProps extends Omit<ComponentProps<typeof Textarea>, "onChange" | "value"> {
  /** What the text goes to, whose host gets the pictures. */
  readonly of: ItemRef;
  readonly value: string;
  /** Is given what makes of the latest text the next one: a picture may come once more was written, or the field is gone. */
  readonly onWrite: (to: (text: string) => string) => void;
}

/**
 * A text in Markdown for a host. A picture that is pasted or dropped goes there, and is shown by its address. An address
 * that is pasted over words makes a link of them.
 */
export function MarkdownField({ of, value, onWrite, ...field }: MarkdownFieldProps) {
  const start = useStart();
  const putPicture = usePutPicture(of);

  const put = (pictures: ReadonlyArray<File>, { selectionStart, selectionEnd }: HTMLTextAreaElement) => {
    const waiting = pictures.map((file) => ({ file, sign: `![Uploading ${file.name}…](#${crypto.randomUUID()})` }));
    const signs = waiting.map(({ sign }) => sign).join("\n");
    onWrite((text) => `${text.slice(0, selectionStart)}${signs}${text.slice(selectionEnd)}`);
    for (const { file, sign } of waiting) {
      const become = (next: string) =>
        Effect.sync(() => {
          onWrite((text) => text.replace(sign, () => next));
        });
      start(
        Effect.promise(() => file.arrayBuffer()).pipe(
          Effect.flatMap((bytes) => putPicture(file.name, new Uint8Array(bytes))),
          Effect.flatMap((address) => become(`![${file.name.replace(/\.[^.]*$/, "")}](${address})`)),
          Effect.tapError(() => become("")),
          orTell("Couldn't upload the picture"),
        ),
      );
    }
  };

  const take = (event: ClipboardEvent<HTMLTextAreaElement> | DragEvent<HTMLTextAreaElement>, data: DataTransfer) => {
    const pictures = picturesIn(data);
    if (pictures.length > 0) {
      event.preventDefault();
      put(pictures, event.currentTarget);
    }
    return pictures.length > 0;
  };

  return (
    <Textarea
      {...field}
      value={value}
      onChange={({ target }) => {
        const next = target.value;
        onWrite(() => next);
      }}
      onPaste={(event) => {
        if (take(event, event.clipboardData)) {
          return;
        }
        const address = event.clipboardData.getData("text/plain").trim();
        const { selectionStart: from, selectionEnd: to } = event.currentTarget;
        const words = value.slice(from, to);
        if (words.trim() !== "" && ADDRESS.test(address) && !ADDRESS.test(words)) {
          event.preventDefault();
          onWrite((text) => `${text.slice(0, from)}[${words}](${address})${text.slice(to)}`);
        }
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
        }
      }}
      onDrop={(event) => {
        take(event, event.dataTransfer);
      }}
    />
  );
}
