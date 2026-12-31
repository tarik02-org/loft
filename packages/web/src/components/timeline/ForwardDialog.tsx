import { answered, unheard } from "@loft/utils/answering";
import { useForwardTo } from "@loft/client/conversation/useForwardTo";
import type { Project } from "@loft/domain/Project";
import { fragmentId } from "@loft/domain/Reference";
import type { Reference } from "@loft/domain/Reference";
import type { Thread } from "@loft/domain/Thread";
import { evidentSecret } from "@loft/domain/evidentSecret";
import { AUTHORS } from "@loft/domain/Citation";
import { Button } from "@loft/ui/button";
import { Modal, ModalView } from "@loft/ui/dialogs";
import { Note } from "@loft/ui/notes";
import { isTypedOnScreen } from "@loft/ui/screenKeyboard";
import { Textarea } from "@loft/ui/textarea";
import { showToast } from "@loft/ui/toasts";
import { useUnsaved } from "@loft/ui/unsaved";
import * as Excerpt from "@loft/utils/Excerpt";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { WhereButton, WhereList } from "#/components/projects/WhereList.tsx";
import type { Where } from "@loft/client/projects/projectChoices";

const LONGEST_SHOWN = 600;

export interface ForwardDialogProps {
  /** Where it was said. */
  readonly thread: Thread;
  readonly project: Project;
  readonly places: ReadonlyArray<Reference>;
  readonly onClose: () => void;
}

/** Hands on what was said in a thread: to another one, or to a new one in a project. */
export function ForwardDialog({ thread, project, places, onClose }: ForwardDialogProps) {
  const [where, setWhere] = useState<Where>();
  const [isChoosing, setIsChoosing] = useState(false);
  const [text, setText] = useState("");
  const navigate = useNavigate();
  const forwarding = useForwardTo({ thread, project, places, where });
  const { all, left, problem, canSend } = forwarding;

  // While somebody looks for another place, the one before may be out of sight.
  const isReady = !isChoosing && !forwarding.isPending;
  /** Answers whether it was handed on. */
  const send = (): Promise<boolean> =>
    canSend && isReady
      ? answered(forwarding.send(text)).then(
          ({ id, title }) => {
            setText("");
            onClose();
            showToast({
              says: `Forwarded to ${title}`,
              action: {
                name: "Open",
                onAct: () => {
                  void navigate({
                    to: "/threads/$threadId",
                    params: { threadId: id },
                    search: { settings: undefined },
                  });
                },
              },
            });
            return true;
          },
          () => false,
        )
      : Promise.resolve(false);

  return (
    <Modal onClose={onClose}>
      <Written
        isTyped={text.trim() !== ""}
        isReady={canSend && isReady}
        onSave={send}
        onDiscard={() => {
          setText("");
        }}
      />
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          unheard(send());
        }}
      >
        <ModalView
          title="Forward"
          error={problem}
          closing="Cancel"
          actions={
            <Button type="submit" disabled={!canSend || !isReady}>
              Forward
            </Button>
          }
          onClose={onClose}
        >
          {where === undefined || isChoosing ? (
            <div className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card">
              <WhereList
                value={where}
                threads={forwarding.threads}
                projects={forwarding.projects}
                all={all.projects}
                headings={[
                  ["thread", "Threads"],
                  ["project", "New thread in"],
                ]}
                onPick={(next) => {
                  setWhere(next);
                  setIsChoosing(false);
                }}
                className="max-h-56"
              />
            </div>
          ) : (
            <WhereButton
              value={where}
              threads={all.threads}
              all={all.projects}
              onClick={() => {
                setIsChoosing(true);
              }}
            />
          )}
          {where !== undefined && !isChoosing && (
            <Textarea
              autoFocus
              rows={2}
              aria-label="Message"
              placeholder="Message"
              enterKeyHint="enter"
              value={text}
              onChange={({ currentTarget: { value } }) => {
                setText(value);
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.altKey &&
                  !event.nativeEvent.isComposing &&
                  !isTypedOnScreen()
                ) {
                  event.preventDefault();
                  unheard(send());
                }
              }}
            />
          )}
          <ul aria-label="What is forwarded" className="empty:hidden grid max-h-48 min-w-0 gap-3 overflow-y-auto">
            {places
              .filter(({ words }) => words !== "")
              .map((one) => (
                <li
                  key={fragmentId(one)}
                  className="min-w-0 border-s-2 border-foreground/20 ps-3 text-muted-foreground"
                >
                  <p className="text-xs">{AUTHORS[one.who]}</p>
                  <p className="line-clamp-4 wrap-anywhere whitespace-pre-line">
                    {evidentSecret(one.words) === undefined
                      ? Excerpt.clip(one.words, LONGEST_SHOWN)
                      : "Left out because it contains a secret"}
                  </p>
                </li>
              ))}
          </ul>
          {left !== undefined && <Note tone="warning">{left}</Note>}
        </ModalView>
      </form>
    </Modal>
  );
}

interface WrittenProps {
  readonly isTyped: boolean;
  readonly isReady: boolean;
  readonly onSave: () => Promise<boolean>;
  readonly onDiscard: () => void;
}

/** Tells the dialog that it is in of the message, which whoever closes it is asked for. */
function Written({ isTyped, isReady, onSave, onDiscard }: WrittenProps) {
  useUnsaved(isTyped, {
    name: "Forward",
    isUnsaved: () => isTyped,
    canBeSaved: () => isReady,
    save: onSave,
    discard: onDiscard,
  });
  return null;
}
