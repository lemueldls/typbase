(() => {
  const path = location.pathname;
  if (path !== "/" && path !== "/welcome" && path !== "/welcome/") return;

  try {
    const root = document.documentElement;
    for (let index = root.style.length - 1; index >= 0; index--) {
      const key = root.style[index];
      if (key && key.startsWith("--")) root.style.removeProperty(key);
    }

    let stored = null;
    try {
      stored = localStorage.getItem("theme");
    } catch {
      // Follow the system preference when storage is unavailable.
    }
    const theme =
      stored === "light" || stored === "dark"
        ? stored
        : window.matchMedia?.("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";

    root.dataset.theme = theme;
    root.style.colorScheme = theme;
  } catch {
    // The component still applies the theme after hydration.
  }
})();
