import { askingAlways } from "@loft/plugin/client/ask";
import { Button } from "@loft/ui/button";
import { useSuspenseQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import { AppWindowIcon } from "lucide-react";

import type { TabRef } from "../Browser.ts";
import type { Aperture } from "./aperture.ts";

const OPEN = "Open browser tab";
const BROWSER = "Open browser";

const thumbnail = Effect.fnUntraced(function* (client: Aperture["client"], id: TabRef["id"], tab: number) {
  const { image } = yield* client.shoot({ id, tab, width: 320 });
  const thumb = new Image();
  thumb.src = `data:image/png;base64,${Base64.encode(image)}`;
  yield* Effect.tryPromise(() => thumb.decode());
  return { src: thumb.src, width: thumb.naturalWidth, height: thumb.naturalHeight };
}, Effect.option);

function Preview({ id, tab, client }: TabRef & Pick<Aperture, "client">) {
  const { data } = useSuspenseQuery({
    queryKey: ["aperture-preview", id, tab],
    queryFn: askingAlways(() => thumbnail(client, id, tab)),
    staleTime: Infinity,
    gcTime: 1000,
  });
  if (Option.isNone(data)) {
    return <div className="px-2 py-1">{OPEN}</div>;
  }
  return <img {...data.value} className="max-h-[60vh] w-auto" alt="" />;
}

interface Props {
  readonly of: { readonly id: TabRef["id"]; readonly tab: number | undefined };
}

export function BrowserPreview({ of: { id, tab }, client }: Props & Pick<Aperture, "client">) {
  return tab === undefined ? <div className="px-2 py-1">{BROWSER}</div> : <Preview client={client} id={id} tab={tab} />;
}

export function BrowserAction({ of: { tab }, open }: Props & { readonly open: () => void }) {
  return (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      aria-label={tab === undefined ? BROWSER : OPEN}
      className="size-6"
      onClick={(event) => {
        event.stopPropagation();
        open();
      }}
    >
      <AppWindowIcon className="size-3.5" />
    </Button>
  );
}
