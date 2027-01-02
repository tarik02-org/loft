import { showHidden } from "@loft/domain/hiddenText";
import { ANOTHER, isLeave } from "@loft/domain/Request";
import { OtherDraft } from "@loft/plugin/kit/OtherDraft";
import { Button } from "@loft/ui/button";
import { Input } from "@loft/ui/input";
import { Textarea } from "@loft/ui/textarea";
import { cn } from "@loft/ui/utils";
import { Fold } from "@loft/ui/Fold";
import { useContext, useId, useRef } from "react";
import type {
  ClipboardEventHandler,
  ComponentProps,
  DragEventHandler,
  MouseEvent,
  ReactElement,
  ReactNode,
} from "react";

import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { useCommands } from "@loft/client/commands/offers";
import { Numbered } from "@loft/ui/ChoiceRows";
import { AlsoAsked } from "#/components/plugins/AsksElsewhere.tsx";
import { AskedBecause } from "#/components/requests/AskedBecause.tsx";
import { CardMark } from "#/components/requests/GoesOn.tsx";
import { RuleButton } from "#/components/requests/RuleButton.tsx";
import { ThumbContext } from "#/components/requests/ThumbContext.ts";
import { ThumbFoot } from "#/components/requests/ThumbFoot.tsx";
import { Sentence } from "#/components/requests/Sentence.tsx";
import { filesOf } from "@loft/client/answering/useAnswering";
import type { Answering } from "@loft/client/answering/useAnswering";
import type { LongerState } from "@loft/client/answering/useLonger";
import { useCardKeys } from "#/components/requests/useCardKeys.ts";
import { useMeantPresses } from "#/components/requests/useMeantPresses.ts";
import type { CardProps } from "#/components/requests/useRequest.ts";
import { useConversation } from "#/dock/panel.ts";

/**
 * Has a press on a button leave the focus where it is. A message field that loses it on a phone gets lower, and the
 * keyboard goes: the card would move under the finger, and the next press be on another button.
 */
const keepFocus = (event: MouseEvent) => {
  if (event.target instanceof Element && event.target.closest("button, [role=button]") !== null) {
    event.preventDefault();
  }
};

/** What it can be answered with. */
export interface Offer {
  /** What it does, where the label may be the same for something else. */
  readonly id?: string;
  readonly label: string;
  /** What it means, where the label does not say all. */
  readonly says?: string;
  readonly variant?: ComponentProps<typeof Button>["variant"];
  /** Without it, it sends what is filled in. */
  readonly press?: () => void;
  readonly isDisabled?: boolean;
}

interface FrameProps extends CardProps {
  readonly state: Answering;
  /** Whether its agent goes on without an answer, so that nothing is urgent. */
  readonly isQuiet?: boolean;
  /** All it says is the agent's or a server's word, so words alone are plain text. */
  readonly title: string | ReactElement;
  /** The first one, if it is given with one press, is what the key for allowing does. */
  readonly offers: ReadonlyArray<Offer>;
  /** What numbers choose within the card. Without it they choose among the answers themselves. */
  readonly onNumber?: ((n: number) => boolean) | undefined;
  /** Sends what is filled in. */
  readonly onSend: () => void;
  /** Whether something is filled in, so that Enter sends it also from outside of the card. */
  readonly isFilled?: boolean;
  /** Before what it is answered with, and behind that. */
  readonly beside?: ReactNode;
  readonly behind?: ReactNode;
  /** Who has it asked. */
  readonly why?: string | undefined;
  readonly longer?: LongerState | undefined;
  /** Takes away what is kept beside the draft, once it is declined. */
  readonly letGo?: (() => void) | undefined;
  /** Over the title. */
  readonly above?: ReactNode;
  readonly children?: ReactNode;
  readonly onPaste?: ClipboardEventHandler;
  readonly onDrop?: DragEventHandler;
  readonly onDragOver?: DragEventHandler;
}

/**
 * The card of all that asks a person: what it is, what it is answered with, and its keys. A number chooses, and Enter
 * sends. What is between is of each kind.
 */
export function RequestFrame({
  request,
  by,
  className,
  actionsRef,
  isAsked = false,
  state: { name, draft, change, decline, goBack, sendDeclined, isPending, problem },
  title,
  offers,
  onNumber,
  onSend,
  isFilled = false,
  isQuiet = false,
  beside,
  behind,
  why,
  longer,
  letGo,
  above,
  children,
  ...events
}: FrameProps) {
  const { id, programs } = request;
  const titleId = useId();
  const { isInSight } = useConversation();
  const { labelOf } = useShortcuts();
  const last: Offer = { label: "Decline…", press: decline };
  const buttonsShown = longer?.isBlocked
    ? offers.map((offer, index) => (index === 0 ? { ...offer, isDisabled: true } : offer))
    : offers;
  const all = [...buttonsShown, last];
  const [first] = buttonsShown;
  const idOf = ({ id: own, label }: Offer) => own ?? label;
  const isOpen = isAsked && !draft.declining && !isPending;
  const isByThumb = useContext(ThumbContext);
  const own = useRef<HTMLDivElement>(null);
  const buttons = actionsRef ?? own;
  const onlyMeant = useMeantPresses(
    [id, draft.declining, longer?.isOpen, ...offers.map(({ label }) => label)].join(" "),
    buttons,
  );
  // Some are behind a button there, and nobody is to choose what they do not see.
  const isByNumber = isAsked && onNumber === undefined && !isByThumb;
  useCommands(
    {
      "request.allow": isOpen && onNumber === undefined ? first?.press : undefined,
      "request.decline": isOpen ? last.press : undefined,
    },
    { when: isInSight },
  );
  useCardKeys(isOpen, {
    // Somebody may begin a message with a number, and leave is not to be given by that.
    isInMessage: !isByNumber,
    onNumber:
      onNumber ??
      ((n) => {
        const offer = isByNumber ? all[n - 1] : undefined;
        if (offer !== undefined) {
          change({ chosen: idOf(offer) });
        }
        return offer !== undefined;
      }),
    onEnter: () => {
      const picked = isByNumber ? all.find((offer) => idOf(offer) === draft.chosen) : undefined;
      if (picked !== undefined) {
        (picked.press ?? onSend)();
      } else if (isFilled) {
        onSend();
      }
      return picked !== undefined || isFilled;
    },
  });
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- it does nothing itself: it is for the buttons in it
    <form
      noValidate
      aria-labelledby={titleId}
      className={cn(
        "flex flex-col gap-3 rounded-2xl border bg-card px-4 py-3 text-sm shadow-xs/5",
        !isQuiet && "border-warning/40",
        isByThumb && "pt-4 text-base",
        className,
      )}
      onSubmit={(event) => {
        event.preventDefault();
        if (isPending) {
          return;
        }
        if (draft.declining) {
          sendDeclined(longer, letGo);
        } else {
          onSend();
        }
      }}
      {...events}
      onMouseDown={isByThumb ? keepFocus : undefined}
    >
      <OtherDraft names={[name, filesOf(id)]} />
      {above}
      <header className="flex min-w-0 items-start gap-2">
        <CardMark request={request} isQuiet={isQuiet} />
        <h3 id={titleId} className="min-w-0 flex-1 font-medium wrap-anywhere">
          {typeof title === "string" ? showHidden(title) : title}
        </h3>
        <span className="flex max-w-1/2 shrink-0 text-xs leading-5 text-muted-foreground">
          {by !== undefined && <span className="truncate">Subagent {by}</span>}
          {request.answer === null && request.leftAt !== undefined && (
            <span className="shrink-0 not-first:before:content-['_·_'] not-first:before:whitespace-pre">Continued</span>
          )}
          <span className="shrink-0 not-first:not-empty:before:content-['_·_'] not-first:not-empty:before:whitespace-pre">
            <AlsoAsked request={request} />
          </span>
        </span>
        {isLeave(request.ask) && <RuleButton request={request} ask={request.ask} />}
      </header>
      {programs !== undefined && (
        <p className="wrap-anywhere">
          This work was requested from outside by <span className="font-medium">{showHidden(programs.join(", "))}</span>
          .
        </p>
      )}
      <AskedBecause ask={request.ask} />
      {isLeave(request.ask) && request.ask.asked?.isAnother === true && <p className="wrap-anywhere">{ANOTHER}</p>}
      <div className="flex min-h-0 flex-col">
        {/* Its padding keeps the rings of focused fields from being cut. */}
        <div className="-m-1 grid min-h-0 scroll-py-1 gap-3 overflow-y-auto p-1 empty:hidden">
          {/* With a keyboard there is only room for what to do instead. */}
          {!(isByThumb && draft.declining) && children}
        </div>
        <div ref={buttons} className="flex shrink-0 flex-col gap-3 pt-3 [:empty+&]:pt-0" onClickCapture={onlyMeant}>
          {draft.declining &&
            (isByThumb ? (
              <Textarea
                autoFocus
                rows={2}
                className="[&_textarea]:resize-none"
                aria-label="What to do instead"
                placeholder="What should it do instead?"
                value={draft.note}
                onChange={(event) => {
                  change({ note: event.currentTarget.value });
                }}
              />
            ) : (
              <Input
                autoFocus
                aria-label="What to do instead"
                placeholder="What should it do instead? (optional)"
                value={draft.note}
                onChange={(event) => {
                  change({ note: event.currentTarget.value });
                }}
              />
            ))}
          {why !== undefined && (
            <p className="text-muted-foreground wrap-anywhere first-letter:uppercase">
              {showHidden(why.replace(/\.?$/, "."))}
            </p>
          )}
          {problem !== undefined && <p className="text-error-foreground">{problem}</p>}
          <div>
            {longer !== undefined && (
              <Fold open={longer.isOpen}>
                <div className="pb-3">
                  <Sentence {...longer.sentence} />
                </div>
              </Fold>
            )}
            {isByThumb ? (
              <ThumbFoot
                isDeclining={draft.declining}
                isPending={isPending}
                offers={buttonsShown}
                beside={beside}
                behind={behind}
                longer={longer}
                onSend={onSend}
                onDecline={decline}
                onBack={goBack}
              />
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {draft.declining ? (
                  <>
                    <Button type="submit" size="sm" variant="destructive" disabled={isPending || longer?.isBlocked}>
                      Decline
                    </Button>
                    {longer !== undefined && (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-expanded={longer.isOpen}
                        data-keeps-place=""
                        className="aria-expanded:bg-accent"
                        onClick={longer.press}
                      >
                        For longer…
                      </Button>
                    )}
                    <Button size="sm" variant="ghost-muted" onClick={goBack}>
                      Back
                    </Button>
                  </>
                ) : (
                  <>
                    {beside}
                    {all.map((offer, index) => {
                      const { label, says, variant, press, isDisabled = false } = offer;
                      const isLast = index === offers.length;
                      const key = isLast
                        ? "request.decline"
                        : index === 0 && press !== undefined
                          ? "request.allow"
                          : undefined;
                      return (
                        <Button
                          key={idOf(offer)}
                          type={press === undefined ? "submit" : "button"}
                          size="sm"
                          variant={variant ?? (isLast ? "ghost-muted" : index === 0 ? "default" : "outline")}
                          title={isAsked && key !== undefined ? withKeys(says ?? label, labelOf(key)) : says}
                          disabled={isPending || isDisabled}
                          aria-expanded={press !== undefined && press === longer?.press ? longer.isOpen : undefined}
                          data-keeps-place={press !== undefined && press === longer?.press ? "" : undefined}
                          aria-current={isByNumber && draft.chosen === idOf(offer) ? true : undefined}
                          className="aria-expanded:bg-accent aria-current:ring-2 aria-current:ring-ring aria-current:ring-offset-2 aria-current:ring-offset-card"
                          onClick={press}
                        >
                          {isByNumber && <Numbered n={index + 1} />}
                          <span className="max-w-56 truncate">{label}</span>
                        </Button>
                      );
                    })}
                    {behind}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
