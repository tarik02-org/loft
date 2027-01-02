import { showHidden } from "@loft/domain/hiddenText";
import { Connections } from "@loft/plugin/web/Connections";
import { Items, makeItemRow } from "@loft/plugin/web/Item";
import { Listed } from "@loft/plugin/web/Listed";
import type { WakingThing } from "@loft/plugin/web/Listed";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BellOffIcon, ShipWheelIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Client, useStopWatching, within } from "../client/clusters.ts";
import { kubernetesClient } from "../client/plugin.ts";
import { NOTICE, summaryOf } from "../Notice.ts";
import type { Notice } from "../Notice.ts";
import { WatchId } from "../Watch.ts";
import { ClustersKnown } from "./ClustersKnown.tsx";

const ClustersPage = later(() => import("./Clusters.tsx").then((file) => file.Clusters));
const AddCluster = dialogLater(() => import("./Clusters.tsx").then((file) => file.AddCluster));

interface WakingWatchProps {
  readonly id: string;
  readonly children: (thing: WakingThing) => ReactNode;
}
/** Something in a cluster that a thread waits for, as what will wake that. */
function WakingWatch({ id, children }: WakingWatchProps) {
  const stop = useStopWatching();
  return children({
    icon: ShipWheelIcon,
    entries: [
      {
        label: "Stop waking the thread",
        icon: BellOffIcon,
        onSelect: () => {
          stop.mutate(WatchId.make(id), { failed: "Couldn't change what wakes the thread" });
        },
      },
    ],
  });
}

const NoticeDetails = ({ data: { message, note } }: { readonly data: Notice }) => (
  <div className="grid gap-2 text-xs">
    <p data-find="" className="wrap-anywhere whitespace-pre-wrap text-muted-foreground select-text">
      {note}
    </p>
    {message !== undefined && (
      <p data-find="" className="wrap-anywhere whitespace-pre-wrap select-text">
        {showHidden(message)}
      </p>
    )}
  </div>
);

/** Clusters in the app: how they are connected, and what of them wakes threads. */
export const kubernetesWebPlugin = WebPlugin.drawn(kubernetesClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) => {
      const inKubernetes = within(client);
      return Layer.mergeAll(
        Connections.add({
          title: "Kubernetes",
          icon: ShipWheelIcon,
          words: "clusters k8s kubectl kubeconfig flux helm",
          for: "clusters",
          Known: (props) => inKubernetes(<ClustersKnown {...props} />),
          Add: (props) => inKubernetes(<AddCluster {...props} />),
          body: () => inKubernetes(<ClustersPage />),
        }),
        Items.add(
          makeItemRow(NOTICE, ({ data, children }) =>
            children({
              icon: <ShipWheelIcon />,
              title: `${showHidden(data.resource)} in ${data.cluster}`,
              summary: showHidden(summaryOf(data)),
              details: <NoticeDetails data={data} />,
            }),
          ),
        ),
        Listed.add({ at: "wakes", Thing: (props) => inKubernetes(<WakingWatch {...props} />) }),
      );
    }),
  ),
});

export default kubernetesWebPlugin;
