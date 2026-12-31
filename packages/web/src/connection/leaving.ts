/**
 * Calls it when the page may be gone in a moment, until what it answers is called. That may be more than once, and the
 * page may stay: phones close one that is hidden without a word.
 */
export function onLeaving(save: () => void): () => void {
  const onHidden = () => {
    if (document.visibilityState === "hidden") {
      save();
    }
  };
  window.addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", onHidden);
  return () => {
    window.removeEventListener("pagehide", save);
    document.removeEventListener("visibilitychange", onHidden);
  };
}
