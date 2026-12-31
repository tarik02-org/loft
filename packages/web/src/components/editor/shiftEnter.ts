import { Plugin } from "@tiptap/pm/state";

/**
 * On an iPad the editor lets the browser have an Enter first, for the keyboard on the screen, and then tells its keys of
 * one without Shift. This tells them at once of an Enter with Shift, where a real keyboard has it down.
 *
 * What the event says is not enough: the keyboard on the screen says Shift too while a capital letter is up next, but
 * never that Shift itself was pressed.
 */
export function shiftEnter(): Plugin {
  let isHeld = false;
  const onKey = ({ type, key }: KeyboardEvent) => {
    if (key === "Shift") {
      isHeld = type === "keydown";
    }
  };
  // Whoever lets go of it elsewhere tells nobody here.
  const onLeave = () => {
    isHeld = false;
  };
  return new Plugin({
    view: () => {
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("keyup", onKey, true);
      window.addEventListener("blur", onLeave);
      return {
        destroy: () => {
          window.removeEventListener("keydown", onKey, true);
          window.removeEventListener("keyup", onKey, true);
          window.removeEventListener("blur", onLeave);
        },
      };
    },
    props: {
      handleDOMEvents: {
        keydown: (view, event) => {
          const { key, shiftKey, ctrlKey, altKey, metaKey } = event;
          if (key !== "Enter" || !isHeld || !shiftKey || ctrlKey || altKey || metaKey || view.composing) {
            return false;
          }
          const isTaken = view.someProp("handleKeyDown", (handle) => handle(view, event)) === true;
          if (isTaken) {
            event.preventDefault();
          }
          return isTaken;
        },
      },
    },
  });
}
