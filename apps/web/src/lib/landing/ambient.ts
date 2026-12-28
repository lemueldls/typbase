export function pauseAutoplayVideos(root: HTMLElement): void {
  root.querySelectorAll<HTMLVideoElement>("video[autoplay]").forEach((video) => {
    video.autoplay = false;
    video.pause();
  });
}

export function setupLandingReveal(root: HTMLElement, reducedMotion: boolean): () => void {
  if (reducedMotion || !("IntersectionObserver" in window)) return () => {};

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("in");
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.1 },
  );
  for (const element of root.querySelectorAll(".rise")) {
    if (element.getBoundingClientRect().top > innerHeight) {
      element.classList.add("wait");
      observer.observe(element);
    }
  }

  return () => observer.disconnect();
}

export function renderLandingSky(root: HTMLElement): void {
  const day = Math.floor(Date.now() / 86_400_000);
  root.querySelectorAll<HTMLElement>(".band:not(.band-footer)").forEach((band, index) => {
    if (band.classList.contains("band-faq") || band.classList.contains("band-download")) return;
    const night = band.classList.contains("band-atmosphere");
    const hero = band.classList.contains("band-hero");
    const starCount = night ? 130 : hero ? 80 : 54;
    const constellationCount = night ? 8 : hero ? 1 : 0;
    let seed = day * 7 + index * 131 + 1;
    const random = () => (seed = (seed * 48271) % 2_147_483_647) / 2_147_483_647;
    let shapes = "";
    for (let k = 0; k < starCount; k++) {
      shapes += `<circle cx="${random() * 1600}" cy="${random() * 900}" r="${random() * random() * 3 + 0.7}" opacity="${0.3 + random() * 0.6}"/>`;
    }
    for (let c = 0; c < constellationCount; c++) {
      const x = random() * 1500;
      const y = random() * 840;
      const points: Array<[number, number]> = [[x, y]];
      let px = x;
      let py = y;
      for (let k = 0; k < 4; k++) {
        px += random() * 120 - 35;
        py += random() * 130 - 65;
        points.push([px, py]);
      }
      // shapes +=
      //   `<polyline points="${points.join(" ")}"/>` +
      //   points.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="5"/>`).join("");
    }
    band.insertAdjacentHTML(
      "afterbegin",
      `<svg class="sky" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${shapes}</svg>`,
    );
  });

  const phase = ((Date.now() - Date.UTC(2000, 0, 6, 18, 14)) / 86_400_000 / 29.530588853) % 1;
  const cosine = Math.cos(2 * Math.PI * phase);
  const waxing = phase < 0.5;
  root.querySelectorAll<SVGPathElement>(".phase").forEach((element) => {
    element.setAttribute(
      "d",
      `M50 14A36 36 0 0 ${waxing ? 1 : 0} 50 86A${Math.abs(36 * cosine)} 36 0 0 ${waxing ? (cosine > 0 ? 0 : 1) : cosine > 0 ? 1 : 0} 50 14Z`,
    );
  });
}
