import { asking } from "@loft/plugin/client/ask";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { useQuery } from "@tanstack/react-query";
import * as Base64 from "effect/encoding/Base64";
import { AppWindowIcon } from "lucide-react";
import { useState } from "react";

import type { TabRef } from "../Browser.ts";
import type { Aperture } from "./aperture.ts";

const OPEN = "Open browser tab";
const BROWSER = "Open browser";

function Preview({ id, tab, client }: TabRef & Pick<Aperture, "client">) {
  const [image, setImage] = useState<"loading" | "ready" | "broken">("loading");
  const { data, isError } = useQuery({
    queryKey: ["aperture-preview", id, tab],
    queryFn: asking(() => client.shoot({ id, tab, width: 320 })),
    retry: false,
    gcTime: 0,
  });
  if (isError || image === "broken") {
    return <div className="px-1.5 py-0.5">{OPEN}</div>;
  }
  return (
    <div className="w-72 max-w-full">
      <div className="aspect-video overflow-hidden rounded-md bg-muted">
        <div
          className={cn(
            "size-full transition-opacity duration-150 motion-reduce:transition-none",
            image !== "ready" && "opacity-0",
          )}
        >
          {data !== undefined && (
            <img
              className="size-full object-contain"
              alt=""
              src={`data:image/png;base64,${Base64.encode(data.image)}`}
              onLoad={() => setImage("ready")}
              onError={() => setImage("broken")}
            />
          )}
        </div>
      </div>
      <div className="mt-0.5 mb-px h-lh truncate px-1.5">
        {data === undefined ? null : data.title || data.url || OPEN}
      </div>
    </div>
  );
}

interface Props {
  readonly of: { readonly id: TabRef["id"]; readonly tab: number | undefined };
}

export function BrowserPreview({ of: { id, tab }, client }: Props & Pick<Aperture, "client">) {
  return tab === undefined ? (
    <div className="px-1.5 py-0.5">{BROWSER}</div>
  ) : (
    <Preview client={client} id={id} tab={tab} />
  );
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
