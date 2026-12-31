import type * as Thread from "@loft/domain/Thread";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { useSubscriptions } from "@loft/client/queries/lists";
import { Modal, ModalView } from "@loft/ui/dialogs";
import { SubscribeForm } from "#/components/subscriptions/SubscribeForm.tsx";
import { SubscriptionList } from "#/components/subscriptions/SubscriptionList.tsx";
import { Button } from "@loft/ui/button";

export interface SubscriptionsDialogProps {
  readonly threadId: Thread.ThreadId;
  readonly onClose: () => void;
}

/** What wakes one thread. */
export function SubscriptionsDialog({ threadId, onClose }: SubscriptionsDialogProps) {
  const subscriptions = useSubscriptions();
  const [adding, setAdding] = useState(false);
  return (
    <Modal className="sm:max-w-xl" onClose={onClose}>
      {adding ? (
        <SubscribeForm
          threadId={threadId}
          onDone={() => {
            setAdding(false);
          }}
        />
      ) : (
        <ModalView
          title="Events"
          description="These events wake this thread. The agent gets the event with your note."
          closing="Close"
          actions={
            <Button
              onClick={() => {
                setAdding(true);
              }}
            >
              <PlusIcon />
              Add
            </Button>
          }
          onClose={onClose}
        >
          <div className="rounded-xl border border-border/60 bg-card *:not-first:border-t *:not-first:border-border/50">
            <SubscriptionList
              subscriptions={subscriptions.filter((one) => one.threadId === threadId)}
              empty="No events yet."
            />
          </div>
        </ModalView>
      )}
    </Modal>
  );
}
