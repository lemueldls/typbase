import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../..", import.meta.url));
const source = `${root}scripts/og/og-card.typ`;
const fonts = `${root}apps/web/public/fonts/text`;
const output = `${root}apps/web/public/og-image.png`;

const card = {
  title: "Knowledge in Typst.\nYours on the Atmosphere.",
  kind: "Local-first knowledge base",
  author: "",
  host: "typbase.at",
  icon: "/apps/web/public/icon.svg",
  theme: "dark",
  palette: {
    surface: "#18191a",
    surface2: "#202223",
    border: "#35393a",
    text: "#e8e9e8",
    textSecondary: "#a0a8a5",
    accent: "#7fc4bc",
    orange: "#dc9d6d",
    yellow: "#d8b46b",
  },
};

const inputs = [
  ["title", card.title],
  ["kind", card.kind],
  ["author", card.author],
  ["host", card.host],
  ["icon", card.icon],
  ["theme", card.theme],
  ["surface", card.palette.surface],
  ["surface2", card.palette.surface2],
  ["border", card.palette.border],
  ["text", card.palette.text],
  ["textSecondary", card.palette.textSecondary],
  ["accent", card.palette.accent],
  ["orange", card.palette.orange],
  ["yellow", card.palette.yellow],
].flatMap(([key, value]) => ["--input", `${key}=${value}`]);

await exec("typst", [
  "compile",
  source,
  output,
  "--ppi",
  "72",
  "--font-path",
  fonts,
  "--root",
  root,
  ...inputs,
]);

console.log(`wrote ${output}`);
