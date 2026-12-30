#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";

import { forkCard, initCard, installCardUri, publishCardTarget, verifyCard } from "./card";
import { initPlugin, initTheme } from "./init";
import {
  buildPluginFolder,
  publishPluginFolder,
  verifyPluginPath,
  writePluginBundle,
} from "./plugin";
import { publishRelease } from "./release";
import { publishThemeFile, verifyTheme } from "./theme";

const HELP = `typbase

Usage:
  typbase theme init [dir] [--name <name>] [--force]
  typbase theme verify <theme.json> [--strict] [--json]
  typbase theme publish <theme.json> --identifier <handle> [--release 1.0.0] [--slug <slug>]
  typbase plugin init [dir] [--name <name>] [--force]
  typbase plugin verify <dir|file.tbplugin> [--json]
  typbase plugin build <dir> [--out <dir>]
  typbase plugin publish <dir> --identifier <handle> [--slug <slug>]
  typbase card init [dir] [--name <name>] [--force]
  typbase card verify <dir|file.typ> [--json]
  typbase card publish <dir|file.typ> --identifier <handle> [--name <name>] [--slug <slug>] [--release 1.0.0]
  typbase card install <card-uri> [dir] [--force]
  typbase card fork <card-uri> --identifier <handle> [--slug <slug>] [--name <name>] [--release <version>]
  typbase release publish --tag <tag> [--project typbase] [--channel latest] [--repo owner/name] [--dry-run]

Publishing accepts --password or ATP_PASSWORD, and --service or ATP_SERVICE.
The default service is https://bsky.social. Use an app password, not your
account password.

release publish writes software.release.project, manifest, version, and
channel records for a GitHub release. Set GITHUB_TOKEN to read the release
through the GitHub API, or pass --release-json for a saved API response.
--did sets the publisher in a dry run; without it the plan uses a placeholder.
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: "boolean", short: "h" },
    version: { type: "boolean", short: "v" },
    json: { type: "boolean" },
    strict: { type: "boolean" },
    force: { type: "boolean" },
    name: { type: "string" },
    description: { type: "string" },
    license: { type: "string" },
    tags: { type: "string" },
    homepage: { type: "string" },
    repository: { type: "string" },
    "forked-from": { type: "string" },
    out: { type: "string" },
    identifier: { type: "string" },
    password: { type: "string" },
    service: { type: "string" },
    slug: { type: "string" },
    release: { type: "string" },
    changelog: { type: "string" },
    repo: { type: "string" },
    tag: { type: "string" },
    project: { type: "string" },
    channel: { type: "string" },
    "release-json": { type: "string" },
    "dry-run": { type: "boolean" },
    did: { type: "string" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

async function main(): Promise<void> {
  if (values.version) {
    console.log("0.4.8");
    return;
  }
  if (values.help || positionals.length === 0) {
    console.log(HELP);
    return;
  }

  const [group, action, target, destination] = positionals;
  if (group === "theme") {
    if (action === "init") {
      const dir = target ?? ".";
      const name = values.name ?? (path.basename(path.resolve(dir)) || "My theme");
      await initTheme(dir, name, values.force === true);
      console.log(`theme scaffold written to ${dir}`);
      return;
    }

    if (action === "verify") {
      if (!target) fail("theme verify needs a theme.json path");
      const result = await verifyTheme(target, {
        strict: values.strict === true,
      });
      if (values.json) printJson(result);
      else {
        console.log(`${result.ok ? "ok" : "failed"}  ${result.file}`);
        console.log(`name: ${result.name || "-"}`);
        console.log(`schema: ${result.schema || "-"}`);
        console.log(`size: ${result.size} bytes`);
        console.log(`sha256: ${result.hash || "-"}`);
        for (const warning of result.warnings) console.log(`warning: ${warning}`);
        for (const error of result.errors) console.error(`error: ${error}`);
      }
      if (!result.ok) process.exitCode = 1;
      return;
    }

    if (action === "publish") {
      if (!target) fail("theme publish needs a theme.json path");
      const result = await publishThemeFile(target, {
        identifier: values.identifier,
        password: values.password,
        service: values.service,
        slug: values.slug,
        version: values.release,
        changelog: values.changelog,
      });
      if (values.json) printJson(result);
      else {
        console.log(`published ${result.listingUri}`);
        console.log(`release ${result.releaseUri}`);
        console.log(`version ${result.version}`);
        console.log(`sha256 ${result.sha256}`);
      }
      return;
    }

    fail(`unknown theme command "${String(action)}"`);
  }

  if (group === "plugin") {
    if (action === "init") {
      const dir = target ?? ".";
      const name = values.name ?? (path.basename(path.resolve(dir)) || "My plugin");
      await initPlugin(dir, name, values.force === true);
      console.log(`plugin scaffold written to ${dir}`);
      return;
    }

    if (action === "verify") {
      if (!target) fail("plugin verify needs a folder or .tbplugin path");
      const result = await verifyPluginPath(target);
      if (values.json) printJson(result);
      else {
        console.log(`${result.ok ? "ok" : "failed"}  ${result.target}`);
        console.log(`size: ${result.size} bytes`);
        console.log(`sha256: ${result.hash ?? "-"}`);
        if (result.manifest) {
          console.log(
            `manifest: ${result.manifest.name} ${result.manifest.version} (${result.manifest.api})`,
          );
        }
        for (const warning of result.warnings) console.log(`warning: ${warning}`);
        for (const error of result.errors) console.error(`error: ${error}`);
      }
      if (!result.ok) process.exitCode = 1;
      return;
    }

    if (action === "build") {
      if (!target) fail("plugin build needs a folder");
      const out = await writePluginBundle(target, values.out ?? path.join(target, "dist"));
      const build = await buildPluginFolder(target);
      console.log(`wrote ${out}`);
      console.log(`size ${build.artifact.byteLength} bytes`);
      console.log(`sha256 ${build.hash}`);
      return;
    }

    if (action === "publish") {
      if (!target) fail("plugin publish needs a folder");
      const result = await publishPluginFolder(target, {
        identifier: values.identifier,
        password: values.password,
        service: values.service,
        slug: values.slug,
      });
      if (values.json) printJson(result);
      else {
        console.log(`published ${result.listingUri}`);
        console.log(`release ${result.releaseUri}`);
        console.log(`version ${result.version}`);
        console.log(`sha256 ${result.sha256}`);
      }
      return;
    }

    fail(`unknown plugin command "${String(action)}"`);
  }

  if (group === "card") {
    const tags = values.tags
      ?.split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);

    if (action === "init") {
      const dir = target ?? ".";
      const name = values.name ?? (path.basename(path.resolve(dir)) || "My card");
      await initCard(dir, name, values.force === true);
      console.log(`card scaffold written to ${dir}`);
      return;
    }

    if (action === "verify") {
      if (!target) fail("card verify needs a .typ file or package directory");
      const result = await verifyCard(target);
      if (values.json) printJson(result);
      else {
        console.log(`${result.ok ? "ok" : "failed"}  ${result.target}`);
        console.log(`name: ${result.name || "-"}`);
        console.log(`source: ${result.sourcePath || "-"}`);
        console.log(`size: ${result.size} bytes`);
        console.log(`sha256: ${result.hash || "-"}`);
        for (const warning of result.warnings) console.log(`warning: ${warning}`);
        for (const error of result.errors) console.error(`error: ${error}`);
      }
      if (!result.ok) process.exitCode = 1;
      return;
    }

    if (action === "publish") {
      if (!target) fail("card publish needs a .typ file or package directory");
      const result = await publishCardTarget(target, {
        identifier: values.identifier,
        password: values.password,
        service: values.service,
        slug: values.slug,
        name: values.name,
        description: values.description,
        license: values.license,
        tags,
        homepage: values.homepage,
        repository: values.repository,
        forkedFrom: values["forked-from"],
        version: values.release,
        changelog: values.changelog,
      });
      if (values.json) printJson(result);
      else {
        console.log(`published ${result.listingUri}`);
        console.log(`release ${result.releaseUri}`);
        console.log(`version ${result.version}`);
        console.log(`sha256 ${result.sha256}`);
      }
      return;
    }

    if (action === "install") {
      if (!target) fail("card install needs a card listing URI");
      const result = await installCardUri(target, destination, {
        force: values.force === true,
        service: values.service,
      });
      if (values.json) printJson(result);
      else {
        console.log(`installed ${result.listingUri}`);
        console.log(`release ${result.releaseUri}`);
        console.log(`version ${result.version}`);
        console.log(`sha256 ${result.sha256}`);
        console.log(`wrote ${result.file}`);
      }
      return;
    }

    if (action === "fork") {
      if (!target) fail("card fork needs a card listing URI");
      const result = await forkCard(target, {
        identifier: values.identifier,
        password: values.password,
        service: values.service,
        slug: values.slug,
        name: values.name,
        version: values.release,
        changelog: values.changelog,
      });
      if (values.json) printJson(result);
      else {
        console.log(`published ${result.listingUri}`);
        console.log(`release ${result.releaseUri}`);
        console.log(`version ${result.version}`);
        console.log(`sha256 ${result.sha256}`);
        console.log(`forked from ${result.forkedFrom}`);
      }
      return;
    }

    fail(`unknown card command "${String(action)}"`);
  }

  if (group === "release") {
    if (action === "publish") {
      if (!values.tag) fail("release publish needs --tag");
      const result = await publishRelease({
        repo: values.repo ?? process.env.GITHUB_REPOSITORY ?? "lemueldls/typbase",
        tag: values.tag,
        project: values.project,
        channel: values.channel,
        releaseJson: values["release-json"],
        githubToken: process.env.GITHUB_TOKEN,
        did: values.did,
        dryRun: values["dry-run"] === true,
        identifier: values.identifier,
        password: values.password,
        service: values.service,
      });
      if (values.json) printJson(result);
      else {
        console.log(
          `${result.published ? "published" : "dry run (no records written)"}  ${result.project} ${result.version}`,
        );
        console.log(`publisher: ${result.did}`);
        console.log(`project: ${result.projectUri}`);
        console.log(`manifest: ${result.manifestUri ?? "(new TID)"}`);
        console.log(`version: ${result.versionUri}`);
        console.log(`channel: ${result.channelUri}`);
        console.log(`artifacts: ${result.artifacts.length}`);
        for (const artifact of result.artifacts) {
          const targetLabel = artifact.target
            ? [artifact.target.os, artifact.target.architectures?.join(", ")]
                .filter(Boolean)
                .join(" ")
            : "unspecified";
          console.log(
            `  ${artifact.fileName}  ${targetLabel}  ${artifact.size} bytes  ${artifact.cid}`,
          );
        }
        for (const skipped of result.skipped) {
          console.log(`skipped ${skipped.name}: ${skipped.reason}`);
        }
        for (const warning of result.warnings) console.log(`warning: ${warning}`);
        if (result.published) {
          console.log(`version ${result.versionCreated ? "created" : "already present"}`);
          console.log(`channel ${result.channelChanged ? "updated" : "already current"}`);
        }
      }
      return;
    }

    fail(`unknown release command "${String(action)}"`);
  }

  fail(`unknown command "${String(group)}"`);
}

main().catch((cause) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
