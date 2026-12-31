import { startLeft } from "@loft/client/drafts/unstarted";
import { sendLeft } from "@loft/client/drafts/sendLeft";
import { useStartThread } from "@loft/client/queries/threads";
import { useDraftStore } from "@loft/client/views/ownedViews";
import { useStart } from "@loft/plugin/client/start";
import { useEffect, useEffectEvent } from "react";

/** Has the messages go that waited for a connection as the app was closed, and starts the threads that had no answer. */
export function UnsentGoing() {
  const drafts = useDraftStore();
  const { run } = useStartThread();
  const start = useStart();
  const goOn = useEffectEvent(() => {
    start(sendLeft);
    start(startLeft(drafts, run));
  });
  useEffect(() => {
    goOn();
  }, []);
  return null;
}
