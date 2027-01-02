import { useMutation } from "@tanstack/react-query";
import {
  createContext,
  Suspense,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ComponentType, ReactElement, ReactNode } from "react";

import { Waiting } from "#/motion/Waiting.tsx";
import { Boundary, BrokenPart, PartBoundary } from "#/trouble/Boundary.tsx";
import { answered, unheard } from "@loft/utils/answering";
import type { Answering } from "@loft/utils/answering";
import { Button } from "#/base/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "#/base/dialog.tsx";
import { later } from "#/trouble/later.ts";
import { useTypedForm } from "#/base/typedForm.ts";
import { UnsavedContext, useQuestionHere, useUnsavedWithin } from "#/base/unsaved.tsx";
import type { Question } from "#/base/unsaved.tsx";
import { Failed } from "#/base/notes.tsx";
import { showFailure } from "#/base/toasts.tsx";
import { CompactContext } from "#/list/compact.ts";
import { useIsLong } from "#/page/useIsLong.ts";
import { cn } from "#/base/utils.ts";

const PresenceContext = createContext({ open: true, onClosed: (): void => undefined });

/**
 * Holds a dialog that its parent shows and hides. One that is hidden stays, as it was, until its closing has been
 * seen; the next one starts anew.
 */
export function DialogPresence({ children }: { readonly children: ReactElement | undefined }) {
  const [kept, setKept] = useState({ dialog: children, open: children !== undefined, opening: 0 });
  // The same one may come again while it is still closing.
  if (children === undefined ? kept.open : !kept.open || kept.dialog !== children) {
    setKept({
      dialog: children ?? kept.dialog,
      open: children !== undefined,
      opening: children !== undefined && !kept.open ? kept.opening + 1 : kept.opening,
    });
  }
  // Base UI animates only a dialog that was there before it opened, so each is on the page closed at first.
  const [arrived, setArrived] = useState(-1);
  const open = kept.open && arrived === kept.opening;
  const presence = useMemo(
    () => ({
      open,
      onClosed: () => {
        setKept((current) => (current.open ? current : { ...current, dialog: undefined }));
      },
    }),
    [open],
  );
  return (
    <PresenceContext value={presence}>
      {/* What opened it may be a row of a list. */}
      <CompactContext value={false}>
        {kept.dialog !== undefined && (
          <Suspense key={kept.opening}>
            {kept.dialog}
            <Arrival opening={kept.opening} onArrived={setArrived} />
          </Suspense>
        )}
      </CompactContext>
    </PresenceContext>
  );
}

interface ArrivalProps {
  readonly opening: number;
  readonly onArrived: (opening: number) => void;
}

/** Beside a dialog, as it is not on the page before its code has come. */
function Arrival({ opening, onArrived }: ArrivalProps) {
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      onArrived(opening);
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [opening, onArrived]);
  return null;
}

/** For a dialog in a `DialogPresence`: whether it is shown, and what to call once it is out of sight. */
export const useDialogPresence = () => useContext(PresenceContext);

/** An answer to `onSubmit`: there is more to do in the form, which stays open. */
export const STAYS: unique symbol = Symbol("stays");

const FormBusyContext = createContext(false);
/** For what submits a form by itself: whether that goes on, so that it says so where it was pressed. */
export const useIsFormBusy = (): boolean => useContext(FormBusyContext);

/**
 * What the button of a dialog does. Whoever has closed the dialog meanwhile may be in another one: `mutate` calls its own
 * `onSuccess` only while this is on the page, and what failed is said elsewhere then.
 */
function useAnswer<Input>(title: string, answer: (input: Input) => Answering) {
  const { open } = useDialogPresence();
  const isSeen = useRef(false);
  useEffect(() => {
    isSeen.current = open;
    return () => {
      isSeen.current = false;
    };
  }, [open]);
  return useMutation({
    mutationFn: (input: Input) => answered(answer(input)),
    onError: (error) => {
      if (!isSeen.current) {
        showFailure(`Couldn't finish “${title}”`, error);
      }
    },
  });
}

interface ModalProps {
  readonly className?: string | undefined;
  readonly children: ReactNode;
  readonly onClose: () => void;
}

/** The frame alone, without a word to who leaves it. */
function Frame({ children, onClose }: Omit<ModalProps, "className">) {
  const { open, onClosed } = useDialogPresence();
  return (
    <Dialog
      open={open}
      onOpenChange={onClose}
      onOpenChangeComplete={(shown) => {
        if (!shown) {
          onClosed();
        }
      }}
    >
      {children}
    </Dialog>
  );
}

/** Asks who leaves what they have typed, where that is to be asked: once on the page, and in each dialog over it. */
export function UnsavedAsked() {
  const question = useQuestionHere();
  return <DialogPresence>{question === undefined ? undefined : <UnsavedQuestion {...question} />}</DialogPresence>;
}

function UnsavedQuestion({ names, canBeSaved, isSaving, save, discard, stay }: Question) {
  return (
    <Frame onClose={stay}>
      <DialogContent className="sm:max-w-md">
        <ModalView
          title="Save what you typed?"
          description={names.join(", ")}
          closing="Cancel"
          refusal={
            <Button variant="ghost-muted" disabled={isSaving} onClick={discard}>
              Don't save
            </Button>
          }
          actions={
            <Button isBusy={isSaving} disabled={!canBeSaved} onClick={save}>
              Save
            </Button>
          }
          onClose={stay}
        />
      </DialogContent>
    </Frame>
  );
}

/**
 * A dialog's frame, to be shown in a `DialogPresence`. What is in it may change while it is open. Whoever closes it is
 * asked for what they have typed in it, but not by the button of a form that says "Cancel".
 */
export function Modal({ className = "sm:max-w-md", children, onClose }: ModalProps) {
  const own = useUnsavedWithin();
  const leave = () => {
    if (own === undefined) {
      onClose();
    } else {
      own.leave({ go: onClose });
    }
  };
  return (
    <UnsavedContext value={own}>
      <Frame onClose={leave}>
        <DialogContent className={className}>
          <PartBoundary says={BROKEN} actions={[{ name: "Close", onAct: onClose }]}>
            {children}
          </PartBoundary>
        </DialogContent>
        <UnsavedAsked />
      </Frame>
    </UnsavedContext>
  );
}

const BROKEN = "Something went wrong in this dialog";

interface DialogBoundaryProps {
  readonly plugin?: string | undefined;
  readonly children: ReactNode;
  readonly onClose: () => void;
}

/** Around a dialog that is no `Modal`, or that breaks before it has one: another dialog says so in its place. */
export const DialogBoundary = ({ plugin, children, onClose }: DialogBoundaryProps) => (
  <Boundary
    plugin={plugin}
    instead={(broken) => (
      <Modal onClose={onClose}>
        <BrokenPart
          says={plugin === undefined ? BROKEN : `The plugin ${plugin} stopped working`}
          actions={[{ name: "Close", onAct: onClose }]}
          {...broken}
        />
      </Modal>
    )}
  >
    {children}
  </Boundary>
);

/** Nobody knows yet how large it will be. */
const DialogToCome = () => (
  <div className="wait fixed inset-0 z-50 grid place-items-center bg-black/32">
    <Waiting className="size-24 rounded-2xl border bg-background shadow-lg" />
  </div>
);

/** A dialog that is not in what is loaded first. Another one says so when it cannot be loaded. */
export function dialogLater<Props extends { readonly onClose: () => void }>(
  load: () => Promise<ComponentType<Props>>,
  /** What stands in its place until then, for a large one. */
  outline: ReactNode = <DialogToCome />,
) {
  const Part = later(load);
  return function LaterDialog(props: Props) {
    return (
      <DialogBoundary onClose={props.onClose}>
        <Suspense fallback={outline}>
          <Part {...props} />
        </Suspense>
      </DialogBoundary>
    );
  };
}

interface ModalViewProps {
  readonly title: string;
  readonly description?: ReactNode;
  /** How what is in it is laid out, if not one thing below the other. */
  readonly className?: string;
  readonly children?: ReactNode;
  /** Why it cannot be shown, or why what was pressed was not done. */
  readonly error?: { readonly message: string } | null | undefined;
  /** What the button says that closes it. */
  readonly closing?: string;
  /** The buttons after that one. */
  readonly actions?: ReactNode;
  /** As that of a form: the answer at the other side of the footer. */
  readonly refusal?: ReactNode;
  readonly onClose: () => void;
}

/** What a `Modal` shows that is no form: something to look at, or to press one button for. */
export const ModalView = ({
  title,
  description,
  className,
  children,
  error,
  closing,
  actions,
  refusal,
  onClose,
}: ModalViewProps) => {
  const isFailed = error !== null && error !== undefined;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description !== undefined && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>
      {(children !== undefined || isFailed) && (
        <DialogPanel className={cn("grid gap-4 space-y-0 text-sm", className)}>
          {children}
          {isFailed && (
            <div className="col-span-full">
              <Failed error={error} />
            </div>
          )}
        </DialogPanel>
      )}
      {(closing !== undefined || actions !== undefined) && (
        <DialogFooter>
          {refusal !== undefined && <div className="flex max-sm:flex-col sm:me-auto">{refusal}</div>}
          {closing !== undefined && (
            <Button variant="outline" onClick={onClose}>
              {closing}
            </Button>
          )}
          {actions}
        </DialogFooter>
      )}
    </>
  );
};

/** One that is all there is in its dialog. */
export const ViewDialog = ({ width, ...view }: ModalViewProps & { readonly width?: string }) => (
  <Modal {...(width === undefined ? {} : { className: width })} onClose={view.onClose}>
    <ModalView {...view} />
  </Modal>
);

/** For a form that is kept while it is not saved yet. */
export interface FormDraft {
  /** Hears what is in it, by the names of its fields, whenever that may have changed. No password is among them. */
  readonly onFilled: (fields: Readonly<Record<string, string>>) => void;
  /** Throws away what is kept; nothing while nothing is. */
  readonly onDiscard: (() => void) | undefined;
  /** Above its fields. */
  readonly notice?: ReactNode;
}

interface FormProps {
  readonly title: string;
  readonly description?: string;
  /** What its button says; `Save` without it. With `null` it has none, as something in it submits it. */
  readonly action?: string | null;
  /** Whether what its button does cannot be taken back. */
  readonly isDestructive?: boolean;
  /** The other answer, where "Cancel" is none: at the other side of the footer, so that neither is taken for the other. */
  readonly refusal?: ReactNode;
  readonly children: ReactNode;
  /** The form stays as it is until this is over, and is closed then unless the answer is `STAYS`. */
  readonly onSubmit: (form: FormData) => Answering;
  readonly draft?: FormDraft | undefined;
  /** Something was changed after it was not saved. */
  readonly onMended?: () => void;
  /** After what was submitted is saved. */
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

/** Why a form was not saved. Brought into sight, as a long one ends below what is seen of it. */
function Refusal({ error, isOver }: { readonly error: Error; readonly isOver: boolean }) {
  const line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    line.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    // It keeps its room, or the dialog would move under who writes.
    <div ref={line} className={cn("scroll-mb-6", isOver && "invisible")}>
      <Failed error={error} />
    </div>
  );
}

/** What is in each field of a form that may be kept: no password, and no file. */
const fieldsOf = (form: HTMLFormElement): Readonly<Record<string, string>> => {
  const secret = new Set([...form.querySelectorAll<HTMLInputElement>("input[type=password]")].map(({ name }) => name));
  return Object.fromEntries(
    [...new FormData(form)].flatMap(([name, value]) =>
      typeof value === "string" && !secret.has(name) ? [[name, value]] : [],
    ),
  );
};

/** A form as the content of a `Modal`. It shows why it could not be saved. */
export function ModalForm({
  title,
  description,
  action = "Save",
  isDestructive = false,
  refusal,
  children,
  onSubmit,
  draft,
  onMended,
  onSaved,
  onCancel,
}: FormProps) {
  const submit = useAnswer(title, onSubmit);
  const isBusy = useIsLong(submit.isPending);
  const form = useRef<HTMLFormElement>(null);
  /** Known at once, and not only once it is drawn: a press may come twice. */
  const isSending = useRef(false);
  /** Where the person was in it as they sent it. */
  const from = useRef<Element>(null);
  useEffect(() => {
    // What is disabled loses the focus.
    if (!isBusy && submit.error !== null && from.current instanceof HTMLElement && from.current.isConnected) {
      from.current.focus();
    }
  }, [isBusy, submit.error]);
  const { open } = useDialogPresence();
  /** Whether it is saved, and only still there while the dialog goes. */
  const isOver = useRef(false);
  /** Answers whether it is saved and has no more to say. */
  const send = (): Promise<boolean> => {
    if (form.current === null || isSending.current) {
      return Promise.resolve(false);
    }
    isSending.current = true;
    setIsMended(false);
    from.current = document.activeElement;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    // Not `mutateAsync`: whoever has closed the dialog meanwhile may be in another one, which this is not to close.
    submit.mutate(new FormData(form.current), {
      onSuccess: (answer) => {
        isOver.current = answer !== STAYS;
        if (isOver.current) {
          onSaved();
        }
      },
      onSettled: () => {
        isSending.current = false;
        resolve(isOver.current);
      },
    });
    return promise;
  };
  const noteTyped = useTypedForm(form, {
    name: title,
    // What a draft keeps is there again.
    isOpen: () => open && draft === undefined && !isSending.current && !isOver.current,
    save: send,
  });
  const tell = useEffectEvent(() => {
    if (form.current !== null && draft !== undefined) {
      draft.onFilled(fieldsOf(form.current));
    }
  });
  // What is chosen beside fields is drawn again as it changes.
  useEffect(() => {
    tell();
  });
  const [typed, setTyped] = useState(0);
  const [isMended, setIsMended] = useState(false);
  const onTyped = () => {
    noteTyped();
    if (draft !== undefined) {
      // Fields that are made of others have theirs only once they are drawn.
      setTyped(typed + 1);
    }
    if (submit.error !== null && !isMended) {
      setIsMended(true);
      onMended?.();
    }
  };
  return (
    <form
      ref={form}
      className="contents"
      onInput={onTyped}
      onChange={onTyped}
      onSubmit={(event) => {
        event.preventDefault();
        // The dialog is inside other forms for React, though not on the page.
        event.stopPropagation();
        unheard(send());
      }}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description !== undefined && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>
      <DialogPanel className="grid gap-5 space-y-0 text-sm">
        <fieldset disabled={isBusy} className="contents">
          <FormBusyContext value={isBusy}>{children}</FormBusyContext>
          {/* It may come while somebody writes. */}
          {draft?.notice}
        </fieldset>
        {submit.error !== null && <Refusal key={submit.submittedAt} error={submit.error} isOver={isMended} />}
      </DialogPanel>
      <DialogFooter>
        {draft?.onDiscard !== undefined && (
          <Button
            variant="ghost-muted"
            className="sm:me-auto"
            onClick={() => {
              onCancel();
              draft.onDiscard?.();
            }}
          >
            Discard
          </Button>
        )}
        {refusal !== undefined && (
          <fieldset disabled={isBusy} className="flex max-sm:flex-col sm:me-auto">
            {refusal}
          </fieldset>
        )}
        <Button variant="outline" onClick={onCancel}>
          {draft === undefined ? "Cancel" : "Close"}
        </Button>
        {action !== null && (
          <Button type="submit" variant={isDestructive ? "destructive" : "default"} isBusy={submit.isPending}>
            {action}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

interface FormDialogProps extends Omit<FormProps, "onSaved" | "onCancel"> {
  readonly onClose: () => void;
}

/** All forms are as wide as this, so that one does not jump into another. */
export const FORM_WIDTH = "sm:max-w-xl";

/** A form that is all there is in its dialog. */
export const FormDialog = ({ onClose, ...form }: FormDialogProps) => (
  <Modal className={FORM_WIDTH} onClose={onClose}>
    <ModalForm {...form} onSaved={onClose} onCancel={onClose} />
  </Modal>
);

interface Asked {
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly refetch: () => unknown;
}

interface ConfirmDialogProps {
  readonly title: string;
  readonly description: string;
  readonly action: string;
  /** What else there is to know before. */
  readonly children?: ReactNode;
  /** What is asked for to say what is lost: nothing is done before that is known. */
  readonly first?: Asked;
  readonly onConfirm: () => Answering;
  readonly onClose: () => void;
}

/** Asks before something that cannot be taken back. */
export function ConfirmDialog({ title, description, action, children, first, onConfirm, onClose }: ConfirmDialogProps) {
  const confirm = useAnswer(title, onConfirm);
  return (
    <Modal onClose={onClose}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {children}
        {first !== undefined && first.error !== null && (
          <div className="flex flex-wrap items-center gap-3">
            <Failed error={first.error} />
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                first.refetch();
              }}
            >
              Try again
            </Button>
          </div>
        )}
        <Failed error={confirm.error} />
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          isBusy={confirm.isPending}
          disabled={first?.isPending === true || (first?.error ?? null) !== null}
          onClick={() => {
            confirm.mutate(undefined, { onSuccess: onClose });
          }}
        >
          {action}
        </Button>
      </DialogFooter>
    </Modal>
  );
}
