import type { FileId, TypstState } from "@typbase/engine";

import { hoverTooltip } from "@codemirror/view";

import { docsModifierHeld } from "./docs-links";
import { parseBackticks } from "./highlight";

export const typstHoverTooltip = (fileId: FileId, typstState: TypstState) =>
  hoverTooltip(
    (view, pos, side) => {
      if (docsModifierHeld(view)) return null;

      let tooltip: ReturnType<TypstState["hover"]>;
      try {
        tooltip = typstState.hover(fileId, pos, side);
      } catch (error) {
        console.error("[typst] hover panicked:", error);

        return null;
      }

      if (tooltip) {
        return {
          pos,
          create() {
            const div = document.createElement("div");

            if (tooltip.startsWith("<code>")) {
              const pre = document.createElement("pre");
              pre.innerHTML = tooltip;
              div.appendChild(pre);
            } else parseBackticks(tooltip, div);

            return { dom: div };
          },
        };
      }

      return null;
    },
    { hideOnChange: true },
  );
