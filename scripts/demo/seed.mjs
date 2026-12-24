/**
 * Demo workspace contents. The capture script builds this workspace inside the
 * app through its own storage package, so screenshots always start from the
 * same state. See docs/demo.md for the shot list.
 *
 * The demo workspace has no plugins installed.
 */

const HOME = `= Reading log

#let reading = {
  typbase.query("pages")
    .filter(p => p.categoryId == "reading")
}
#let done(p) = {
  typbase.query("backlinks", filter: p.id)
    .any(b => b.title == "Finished reading")
}
#let days = {
  typbase.query("daily")
    .filter(d => d.tags.contains("reading"))
    .len()
}

#let next = reading.find(p => not done(p))

#text(fill: theme.text-secondary)[
  #let finished = reading.filter(done).len()
  #let total = reading.len()
  #finished of #total finished · #days days
]

== Reading

#for page in reading [
  #let status = {
    if done(page) [finished]
    else if page.tags.contains("reading") [reading]
    else [next up]
  }
  - #typbase.page-link(page.id) (#status)
]

== Recent log

#for note in typbase.query("daily").rev().slice(0, 3) [
  - #typbase.page-link(note.id)
]
`;

const SOFTMAX = `= Softmax

The softmax function turns logits into probabilities:

$ op("softmax")(x)_i = exp(x_i) / sum_(j=1)^n exp(x_j) $

In attention it normalizes each row of $Q K^top / sqrt(d_k)$.
`;

const FIBONACCI = `#set heading(numbering: "1.")

= Fibonacci sequence

The Fibonacci sequence is defined through the
recurrence relation $F_n = F_(n-1) + F_(n-2)$.
It can also be expressed in _closed form:_

$ F_n = round(1 / sqrt(5) phi.alt^n), quad
  phi.alt = (1 + sqrt(5)) / 2 $

#let count = 8
#let nums = range(1, count + 1)
#let fib(n) = (
  if n <= 2 { 1 }
  else { fib(n - 1) + fib(n - 2) }
)

The first #count numbers of the sequence are:

#align(center, table(
  columns: count,
  ..nums.map(n => $F_#n$),
  ..nums.map(n => str(fib(n))),
))
`;

const GOLDEN_RATIO = `= Golden ratio

Consecutive Fibonacci ratios approach the golden ratio:

$ phi.alt = lim_(n -> infinity) F_(n+1) / F_n = (1 + sqrt(5)) / 2 $

#let phi = (
  value: (1 + calc.sqrt(5)) / 2,
  label: "golden ratio",
)

See also #typbase.page-link("__FIB__") for the sequence it comes from.
`;

const ATTENTION = `= Attention, from scratch

Scaled dot-product attention:

$ "Attention"(Q, K, V) = op("softmax")((Q K^top) / sqrt(d_k)) V $

//% kind=code
#let rows = ((1, 1), (2, 3), (3, 6), (4, 10), (5, 15))

#for (k, total) in rows [
  #box(width: total * 0.35cm, height: 0.45cm, fill: theme.accent, radius: 2pt)
  #h(0.3em) #k: #total
  #linebreak()
]

== Why divide by $sqrt(d_k)$?

The dot products grow with the dimension, so the softmax saturates.
Scaling keeps the gradients usable.
`;

/** `YYYY-MM-DD` for `offset` days before today, in UTC like the store. */
function isoDay(offset) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);

  return date.toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` for the last three days, oldest first. */
export function recentDays() {
  return [-2, -1, 0].map(isoDay);
}

/**
 * Nuxt serves the Vite dev module graph under `/_nuxt/`, so the bare `/@id/`
 * URL returns 404. Keep this in sync with the app's Vite base.
 */
const DEV_MODULE_BASE = "/_nuxt/";

/**
 * Seeds the demo workspace and returns the page ids the capture script needs.
 * Runs against the app's own `@typbase/storage` module, so the workspace is
 * exactly what the app would have written itself.
 */
export async function seedWorkspace(page, { workspaceId }) {
  const dailyDates = recentDays();

  return page.evaluate(
    async ({ workspaceId: id, home, attention, softmax, fibonacci, golden, daily, moduleBase }) => {
      const { WorkspaceStore, OPFSBackend } = await import(`${moduleBase}@id/@typbase/storage`);

      const backend = await OPFSBackend.open();
      const store = await WorkspaceStore.open(backend, id, { name: "Demo" });

      // Idempotent: clear anything a previous run left in this profile.
      for (const install of store.listPluginInstalls()) await store.uninstallPlugin(install.id);
      for (const existing of store.listPages()) await store.deletePage(existing.id);

      const category = await store.addCategory("Reading");
      const homePage = await store.createPage({ title: "Home", content: home });

      const softmaxPage = await store.createPage({
        title: "Softmax",
        categoryId: category.id,
        content: softmax,
      });

      const fibonacciPage = await store.createPage({ title: "Fibonacci", content: fibonacci });

      const goldenPage = await store.createPage({
        title: "Golden ratio",
        categoryId: category.id,
        tags: ["reading"],
        content: golden.replace("__FIB__", fibonacciPage.id),
      });

      const attentionPage = await store.createPage({
        title: "Attention",
        kind: "notebook",
        categoryId: category.id,
        tags: ["reading"],
        content: `${attention.trimEnd()}\n\nSee also #typbase.page-link("${softmaxPage.id}") for the softmax step.\n`,
      });

      const fibText = await store.loadPageText(fibonacciPage.id);
      await store.setPageText(
        fibonacciPage.id,
        `${fibText.trimEnd()}\n\nSee also #typbase.page-link("${goldenPage.id}") for the ratio those ratios approach.\n`,
      );

      const completedReadings = [
        "= Finished reading",
        "",
        "Completed reading so far.",
        "",
        `- #typbase.page-link("${softmaxPage.id}")`,
        "",
      ].join("\n");

      await store.createPage({ title: "Finished reading", content: completedReadings });

      const dailyLines = [
        `Started #typbase.page-link("${attentionPage.id}") and wrote down the scaling argument.`,
        `Finished #typbase.page-link("${softmaxPage.id}") and added it to the reading log.`,
        `Started #typbase.page-link("${goldenPage.id}") and connected it to #typbase.page-link("${fibonacciPage.id}").`,
      ];

      for (const [index, date] of daily.entries()) {
        const note = await store.createDailyNote(date);
        const template = await store.loadPageText(note.id);
        await store.setPageText(note.id, `${template.trimEnd()}\n\n${dailyLines[index]}\n`);
        await store.updatePageDetails(note.id, { tags: ["reading"] });
      }

      store.updateSettings({
        name: "Demo",
        homePageId: homePage.id,
        theme: "light",
        themeName: "default",
        uiSize: "default",
        uiDensity: "default",
        uiRadius: "default",
        spellcheck: "off",
      });

      await store.flush();
      await backend.write(
        "workspaces.json",
        new TextEncoder().encode(
          JSON.stringify([
            {
              id,
              name: "Demo",
              icon: "alternate_email",
              createdAt: Date.now(),
              lastOpenedAt: Date.now(),
            },
          ]),
        ),
      );

      return {
        home: homePage.id,
        attention: attentionPage.id,
        softmax: softmaxPage.id,
        fibonacci: fibonacciPage.id,
        golden: goldenPage.id,
      };
    },
    {
      workspaceId,
      home: HOME,
      attention: ATTENTION,
      softmax: SOFTMAX,
      fibonacci: FIBONACCI,
      golden: GOLDEN_RATIO,
      daily: dailyDates,
      moduleBase: DEV_MODULE_BASE,
    },
  );
}
