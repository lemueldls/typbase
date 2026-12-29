import { afterEach, describe, expect, it, vi } from "vitest";

import { setupLandingTour } from "../src/lib/landing/tour";

class MockButton extends EventTarget {
  dataset: Record<string, string>;
  attributes = new Map<string, string>();
  style = { setProperty: vi.fn() };

  constructor(start: number, end: number) {
    super();
    this.dataset = { a: String(start), b: String(end) };
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
}

class MockVideo extends EventTarget {
  currentTime = 0;
  readyState = 0;
  paused = true;
  play = vi.fn(() => {
    this.paused = false;
    return Promise.resolve();
  });
  pause = vi.fn(() => {
    this.paused = true;
  });
}

class MockIntersectionObserver {
  observe() {}
  disconnect() {}
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("landing tour", () => {
  it("tracks seeks without starting playback", () => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const video = new MockVideo();
    const buttons = [new MockButton(6, 14), new MockButton(17.5, 28)];
    const root = {
      querySelector: () => video,
      querySelectorAll: () => buttons,
    } as unknown as HTMLElement;

    const cleanup = setupLandingTour(root, true);
    video.dispatchEvent(new Event("loadedmetadata"));
    video.currentTime = 25;
    video.dispatchEvent(new Event("timeupdate"));
    video.dispatchEvent(new Event("ended"));

    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("false");
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("true");
    expect(Number(buttons[1]?.style.setProperty.mock.calls.at(-1)?.[1])).toBeCloseTo(0.714);
    expect(video.currentTime).toBe(25);
    expect(video.paused).toBe(true);
    expect(video.play).not.toHaveBeenCalled();

    cleanup();
  });

  it("plays when a chapter is selected", () => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const video = new MockVideo();
    const buttons = [new MockButton(6, 14), new MockButton(17.5, 28)];
    const root = {
      querySelector: () => video,
      querySelectorAll: () => buttons,
    } as unknown as HTMLElement;
    const cleanup = setupLandingTour(root, true);

    buttons[1]?.dispatchEvent(new Event("click"));

    expect(video.currentTime).toBe(17.5);
    expect(video.play).toHaveBeenCalledOnce();
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("true");

    video.currentTime = 56.76;
    video.dispatchEvent(new Event("ended"));

    expect(video.currentTime).toBe(6);
    expect(video.play).toHaveBeenCalledTimes(2);

    cleanup();
  });
});
