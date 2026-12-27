(() => {
  try {
    const path = location.pathname;
    if (path !== "/" && path !== "/welcome" && path !== "/welcome/") return;

    const stored = localStorage.getItem("theme");
    if (stored !== "light" && stored !== "dark") return;

    const root = document.documentElement;
    root.dataset.theme = stored;
    root.style.colorScheme = stored;

    const raw = localStorage.getItem("typbase:themeCache");
    const vars = raw ? JSON.parse(raw).modes?.[stored] : null;
    if (vars) {
      for (const key in vars) root.style.setProperty(key, vars[key]);
      return;
    }
    for (let index = root.style.length - 1; index >= 0; index--) {
      const key = root.style[index];
      if (key && key.startsWith("--color-")) root.style.removeProperty(key);
    }
  } catch {
    // The component still applies the theme after hydration.
  }
})();
