(() => {
  try {
    if (location.pathname !== "/") return;

    const query = new URLSearchParams(location.search);
    const hash = new URLSearchParams(location.hash.slice(1));
    const queryKeys = ["page", "mode", "view", "aside", "atpstate"];
    const hasAppKey = queryKeys.some((key) => query.has(key) || hash.has(key));
    const hasOAuth = (params) => params.has("state") && (params.has("code") || params.has("error"));

    let target = "";
    if (hasAppKey || hasOAuth(query) || hasOAuth(hash)) {
      target = `/app${location.search}${location.hash}`;
    } else if (!location.search && !location.hash) {
      // Query and hash URLs such as campaign links keep the landing page.
      if (localStorage.getItem("typbase:workspacesEmpty") !== null) return;
      if (
        localStorage.getItem("typbase:lastWorkspace") !== null ||
        localStorage.getItem("typbase:themeCache") !== null
      ) {
        target = "/app";
      }
    }
    if (!target) return;

    // Paint the boot splash once before leaving `/`; otherwise the unpainted
    // landing document flashes the bare backdrop while `/app` loads.
    document.documentElement.dataset.appRedirect = "1";
    const go = () => location.replace(target);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(go));
    } else {
      go();
    }
  } catch {
    // A malformed URL or blocked storage keeps the landing page.
  }
})();
