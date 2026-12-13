import { StateEffect } from "@codemirror/state";
import { ViewPlugin } from "@codemirror/view";

export const caretGlideEffect = StateEffect.define();

const CARET_GLIDE_TIMEOUT_MS = 1000;

export const caretGlide = ViewPlugin.define((view) => {
  let timer: number | undefined;

  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    view.dom.classList.remove("cm-cursor-glide");
    view.dom.removeEventListener("transitionend", onEnd);
  };

  const onEnd = (event: TransitionEvent) => {
    if (
      event.target instanceof Element &&
      event.target.classList.contains("cm-cursor-primary") &&
      (event.propertyName === "left" || event.propertyName === "top")
    ) {
      stop();
    }
  };

  return {
    update(update) {
      const glide = update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(caretGlideEffect)),
      );

      if (!glide) {
        if (update.selectionSet || update.docChanged) stop();
        return;
      }

      if (update.startState.selection.main.head === update.state.selection.main.head) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

      view.dom.classList.add("cm-cursor-glide");
      view.dom.addEventListener("transitionend", onEnd);
      clearTimeout(timer);
      timer = window.setTimeout(stop, CARET_GLIDE_TIMEOUT_MS);
    },

    destroy: stop,
  };
});
