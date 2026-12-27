import type { LocaleObject } from "@nuxtjs/i18n";

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineNuxtConfig } from "nuxt/config";
import { build as rolldownBuild } from "rolldown";
import { minifySync } from "rolldown/utils";

const defaultLocale = "en";
const appDescription = "Local-first knowledge base made for Typst and the Atmosphere.";
const appUrl = (process.env.NUXT_PUBLIC_APP_URL || "https://typbase.at").replace(/\/+$/, "");
const appImageUrl = `${appUrl}/og-image.png`;
const siteCssFile = fileURLToPath(new URL("./src/lib/site/templates/site.css", import.meta.url));
const siteRuntimeDir = fileURLToPath(new URL("./src/lib/site/templates/runtime", import.meta.url));

/** Minify one of the inline head scripts from its readable source. */
function inlineScript(name: string): string {
  const file = fileURLToPath(new URL(`./scripts/${name}`, import.meta.url));
  const source = readFileSync(file, "utf8");
  const result = minifySync(file, source, {
    compress: { target: "es2020" },
    mangle: true,
    codegen: true,
  });
  if (result.errors.length) {
    throw new Error(`Failed to minify ${name}: ${result.errors.map(String).join(", ")}`);
  }

  return result.code.trim();
}

const runtimeEntries = {
  "virtual:typbase-site-script": "site.ts",
  "virtual:typbase-graph-script": "graph.ts",
} as const;

async function bundleRuntime(entry: string): Promise<string> {
  const result = await rolldownBuild({
    input: fileURLToPath(new URL(`./src/lib/site/templates/runtime/${entry}`, import.meta.url)),
    platform: "browser",
    write: false,
    logLevel: "silent",
    output: { format: "iife", minify: true },
  });
  const chunk = result.output.find((item) => item.type === "chunk");
  if (!chunk) throw new Error(`Site runtime bundle for ${entry} produced no chunk.`);

  return chunk.code.trim();
}

interface DevServer {
  watcher: { add(path: string): void; on(event: "change", listener: (file: string) => void): void };
  moduleGraph: {
    getModuleById(id: string): { id: string } | undefined;
    invalidateModule(module: { id: string }): void;
  };
  ws: { send(payload: { type: string }): void };
}

function isUrlOnlyWasm(id: string): boolean {
  const path = id.replaceAll("\\", "/");

  return (
    path.endsWith("/engine/pkg/engine_bg.wasm") ||
    path.endsWith("/@typbase/engine/engine_bg.wasm") ||
    path.endsWith("/@takumi-rs/wasm/pkg/takumi_wasm_bg.wasm")
  );
}

/** Compile the published site's vanilla runtimes from TS modules at build time. */
function siteRuntimePlugin() {
  return {
    name: "typbase:site-runtime",
    resolveId(id: string) {
      return id in runtimeEntries ? `\0${id}` : null;
    },
    async load(id: string) {
      if (!id.startsWith("\0virtual:typbase-")) return null;
      const key = id.slice(1) as keyof typeof runtimeEntries;
      const entry = runtimeEntries[key];
      if (!entry) return null;
      const code = await bundleRuntime(entry);

      return `export default ${JSON.stringify(code)};`;
    },
    configureServer(server: DevServer) {
      server.watcher.add(siteRuntimeDir);
      server.watcher.on("change", (file: string) => {
        if (!file.startsWith(siteRuntimeDir)) return;
        for (const id of Object.keys(runtimeEntries)) {
          const mod = server.moduleGraph.getModuleById(`\0${id}`);
          if (mod) server.moduleGraph.invalidateModule(mod);
        }
        server.ws.send({ type: "full-reload" });
      });
    },
  };
}

const appRedirectScript = inlineScript("app-redirect.js");
const landingThemeScript = inlineScript("landing-theme.js");
const oauthCallbackScript = inlineScript("oauth-callback.js");
const themeCacheScript = inlineScript("theme-cache.js");
const locales: LocaleObject[] = [
  { code: "en", dir: "ltr", language: "en-US", file: "en.json" },
  { code: "es", dir: "ltr", language: "es-ES", file: "es.json" },
  { code: "fr", dir: "ltr", language: "fr-FR", file: "fr.json" },
  { code: "de", dir: "ltr", language: "de-DE", file: "de.json" },
  { code: "zh", dir: "ltr", language: "zh-CN", file: "zh.json" },
];

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  srcDir: "src",
  compatibilityDate: "2026-11-23",
  devtools: { enabled: false },
  modules: ["@nuxtjs/i18n", "@vueuse/nuxt/module", "reka-ui/nuxt"],
  typescript: {
    tsConfig: {
      compilerOptions: {
        // Typecheck against airspace's built declarations instead of its source.
        paths: {
          airspace: ["../node_modules/airspace/dist/index.d.mts"],
          "airspace/*": ["../node_modules/airspace/dist/*.d.mts"],
        },
      },
    },
  },
  css: ["~/assets/css/main.css"],
  app: {
    head: {
      title: "Typbase",
      meta: [
        { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
        { name: "description", content: appDescription },
        { name: "theme-color", content: "#fcfcfc", media: "(prefers-color-scheme: light)" },
        { name: "theme-color", content: "#0d0e0f", media: "(prefers-color-scheme: dark)" },
        { name: "mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-title", content: "Typbase" },
        { property: "og:title", content: "Typbase" },
        { property: "og:description", content: appDescription },
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: "Typbase" },
        { property: "og:url", content: `${appUrl}/` },
        { property: "og:image", content: appImageUrl },
        { property: "og:image:type", content: "image/png" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { property: "og:image:alt", content: appDescription },
        { property: "og:locale", content: "en_US" },
      ],
      link: [
        { rel: "canonical", href: `${appUrl}/` },
        { rel: "icon", type: "image/x-icon", href: "/favicon.ico" },
        { rel: "manifest", href: "/site.webmanifest" },
        { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png" },
      ],
      script: [
        {
          innerHTML: appRedirectScript,
          tagPosition: "head",
        },
        {
          innerHTML: oauthCallbackScript,
          tagPosition: "head",
        },
        {
          innerHTML: themeCacheScript,
          tagPosition: "head",
        },
        {
          innerHTML: landingThemeScript,
          tagPosition: "head",
        },
      ],
    },
  },
  vite: {
    plugins: [
      siteRuntimePlugin(),
      {
        name: "typbase:wasm-url",
        apply: "serve",
        enforce: "pre",
        load(id) {
          if (!isUrlOnlyWasm(id)) return null;

          return `export { default } from ${JSON.stringify(`${id}?url`)};`;
        },
      },
      {
        name: "typbase:site-css",
        enforce: "pre",
        resolveId(id) {
          if (id === "virtual:typbase-site-css") return "\0virtual:typbase-site-css";

          return null;
        },
        buildStart() {
          this.addWatchFile(siteCssFile);
        },
        async load(id) {
          if (id !== "\0virtual:typbase-site-css") return null;

          return `export default ${JSON.stringify(await readFile(siteCssFile, "utf8"))};`;
        },
        configureServer(server) {
          server.watcher.add(siteCssFile);
          server.watcher.on("change", (file) => {
            if (file !== siteCssFile) return;

            const mod = server.moduleGraph.getModuleById("\0virtual:typbase-site-css");
            if (mod) server.moduleGraph.invalidateModule(mod);
            server.ws.send({ type: "full-reload" });
          });
        },
      },
      {
        name: "typbase:dev-coep",
        apply: "serve",
        configureServer(server) {
          server.middlewares.use((request, response, next) => {
            response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
            response.setHeader("Cross-Origin-Embedder-Policy", "credentialless");

            if (request.url?.split("?")[0] === "/sw.js") {
              void readFile(new URL("./public/sw.js", import.meta.url), "utf8").then(
                (source) => {
                  response.setHeader("Content-Type", "text/javascript");
                  response.end(source);
                },
                () => next(),
              );

              return;
            }

            next();
          });
        },
      },
      {
        name: "typbase:external-onnx-wasm",
        apply: "build",
        generateBundle(_options, bundle) {
          for (const fileName of Object.keys(bundle)) {
            if (fileName.endsWith(".wasm") && fileName.includes("ort-wasm-simd-threaded")) {
              delete bundle[fileName];
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        "loro-crdt": "loro-crdt/bundler",
        // unifont imports node:process for its Node proxy dispatcher. The
        // browser build has no proxy env, so the shim keeps it inert.
        "node:process": fileURLToPath(new URL("./src/lib/nodeProcessShim.ts", import.meta.url)),
      },
    },
    // experimental: { bundledDev: true },
    optimizeDeps: {
      include: [
        // "@atproto/oauth-client-browser",
        "@codemirror/autocomplete",
        "@codemirror/commands",
        "@codemirror/language",
        "@codemirror/lint",
        "@codemirror/search",
        "@codemirror/state",
        "@codemirror/view",
        "@internationalized/date",
        // "@paralleldrive/cuid2",
        "@replit/codemirror-vim",
        "@tauri-apps/api/app",
        "@tauri-apps/api/core",
        "@tauri-apps/api/event",
        "@tauri-apps/plugin-deep-link",
        "@tauri-apps/plugin-opener",
        "@tauri-apps/plugin-process",
        "@tauri-apps/plugin-updater",
        "airspace",
        "airspace/lexicon",
        "airspace/oauth/browser",
        "d3-force",
        "lru-cache",
        "takumi-js",
        "unifont",
      ],
      exclude: ["loro-crdt", "sqlite-wasm-vec", "harper.js", "harper.js/binaryInlined"],
    },
    server: {
      // middlewareMode: false,
    },
  },
  runtimeConfig: {
    public: {
      appUrl: "http://localhost:3000",
      nativeAppUrl: "",
      pdsUrl: "",
      proxyUrl: process.env.NODE_ENV === "development" ? "http://localhost:3001" : "",
      registryUrl: process.env.NODE_ENV === "development" ? "http://localhost:3002" : "",
    },
  },
  nitro: {
    features: {
      // websocket: true,
    },
    prerender: {
      routes: [
        "/",
        "/welcome",
        "/app",
        "/privacy",
        "/oauth-client-metadata.json",
        "/oauth-client-metadata/native.json",
      ],
      crawlLinks: true,
    },
    routeRules: {
      "/**": {
        headers: {
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Embedder-Policy": "credentialless",
        },
      },
    },
  },
  i18n: {
    locales,
    defaultLocale,
    fallbackLocale: defaultLocale,
    strategy: "no_prefix",
  },
});
