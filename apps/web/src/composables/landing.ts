import type { Ref } from "vue";

import { onBeforeUnmount, onMounted } from "vue";

import { pauseAutoplayVideos, renderLandingSky, setupLandingReveal } from "~/lib/landing/ambient";
// import { setupLandingThread } from "~/lib/landing/thread";
import { setupLandingTour } from "~/lib/landing/tour";

export function useLandingPage(root: Readonly<Ref<HTMLElement | null>>): void {
  const cleanups: Array<() => void> = [];

  onMounted(() => {
    const element = root.value;
    if (!element) return;

    document.documentElement.classList.add("landing-page");
    cleanups.push(() => {
      document.documentElement.classList.remove("landing-page");
    });

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) pauseAutoplayVideos(element);
    cleanups.push(setupLandingReveal(element, reducedMotion));
    renderLandingSky(element);
    cleanups.push(setupLandingTour(element, reducedMotion));
    // cleanups.push(setupLandingThread(element, reducedMotion));
  });

  onBeforeUnmount(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });
}
