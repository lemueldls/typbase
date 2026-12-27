export function setupLandingTour(root: HTMLElement, reducedMotion: boolean): () => void {
  const tour = root.querySelector<HTMLVideoElement>("#tourv");
  const chapters = [...root.querySelectorAll<HTMLButtonElement>(".chap button")];
  if (!tour || chapters.length === 0) return () => {};

  let current = 0;
  const go = (index: number, play: boolean) => {
    current = index;
    chapters.forEach((button, buttonIndex) => {
      button.setAttribute("aria-pressed", String(buttonIndex === index));
      button.style.setProperty("--p", "0");
    });
    tour.currentTime = Number(chapters[index]?.dataset.a ?? 0);
    if (play) void tour.play().catch(() => {});
  };
  const next = () => go((current + 1) % chapters.length, true);
  const onLoadedMetadata = () => go(0, false);
  const onTimeUpdate = () => {
    const button = chapters[current];
    if (!button) return;
    const start = Number(button.dataset.a ?? 0);
    const end = Number(button.dataset.b ?? 0);
    const progress =
      end === start ? 0 : Math.max(0, Math.min(1, (tour.currentTime - start) / (end - start)));
    button.style.setProperty("--p", String(progress));
    if (tour.currentTime >= end) next();
  };
  const onEnded = () => next();
  const chapterHandlers = chapters.map((button, index) => {
    const handler = () => go(index, true);
    button.addEventListener("click", handler);
    return [button, handler] as const;
  });
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (!entry) return;
      if (entry.isIntersecting && !reducedMotion) void tour.play().catch(() => {});
      else tour.pause();
    },
    { threshold: 0.35 },
  );
  tour.addEventListener("loadedmetadata", onLoadedMetadata);
  tour.addEventListener("timeupdate", onTimeUpdate);
  tour.addEventListener("ended", onEnded);
  observer.observe(tour);
  if (tour.readyState) go(0, false);

  return () => {
    tour.pause();
    for (const [button, handler] of chapterHandlers) button.removeEventListener("click", handler);
    tour.removeEventListener("loadedmetadata", onLoadedMetadata);
    tour.removeEventListener("timeupdate", onTimeUpdate);
    tour.removeEventListener("ended", onEnded);
    observer.disconnect();
  };
}
