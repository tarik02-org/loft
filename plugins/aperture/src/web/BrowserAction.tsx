import { asking } from "@loft/plugin/client/ask";
import { Button } from "@loft/ui/button";
import { Tip } from "@loft/ui/Tip";
import { useQuery } from "@tanstack/react-query";
import * as Base64 from "effect/encoding/Base64";
import { AppWindowIcon } from "lucide-react";
import { useState } from "react";

import type { TabRef } from "../Browser.ts";
import type { Aperture } from "./aperture.ts";

const OPEN = "Open browser tab";

function Preview({ id, tab, client }: TabRef & Pick<Aperture, "client">) {
  const [broken, setBroken] = useState(false);
  const { data } = useQuery({
    queryKey: ["aperture-preview", id, tab],
    queryFn: asking(() => client.shoot({ id, tab, width: 320 })),
    retry: false,
    gcTime: 0,
  });
  return data === undefined || broken ? (
    OPEN
  ) : (
    <>
      <img
        className="my-1 max-h-48 w-72 rounded-sm object-contain"
        alt=""
        src={`data:image/png;base64,${Base64.encode(data.image)}`}
        onError={() => {
          setBroken(true);
        }}
      />
      <div className="truncate">{data.title || data.url || OPEN}</div>
    </>
  );
}

interface Props extends Pick<Aperture, "client"> {
  readonly of: { readonly id: TabRef["id"]; readonly tab: number | undefined };
  readonly open: () => void;
}

export function BrowserAction({ of: { id, tab }, client, open }: Props) {
  const label = tab === undefined ? "Open browser" : OPEN;
  return (
    <Tip says={tab === undefined ? label : <Preview key={`${id}/${tab}`} client={client} id={id} tab={tab} />}>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={label}
        className="size-6"
        onClick={(event) => {
          event.stopPropagation();
          open();
        }}
      >
        <AppWindowIcon className="size-3.5" />
      </Button>
    </Tip>
  );
}
