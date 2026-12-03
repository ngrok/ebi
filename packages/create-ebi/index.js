#!/usr/bin/env node
// Copies a template into a new directory. Why no prompts: an agent runs this command too, and a
// prompt would stop it. Each choice is a flag with a default.
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import own from "./package.json" with { type: "json" };

const TEMPLATES = ["site", "app"];
const USAGE = `Usage: create-ebi <directory> [--template site|app]

  --template site  Prerendered pages and a form (default)
  --template app   A dashboard: client routes with TanStack Query, and a server route with a form

Both templates use ngrok's mantle design system and serve with @ngrok/app-server.`;

/**
 * Stops with a message that says what to do.
 * @param {string} message - What went wrong and how to fix it.
 * @returns {never} Nothing: the process exits.
 */
function fail(message) {
	process.stderr.write(`create-ebi: ${message}\n\n${USAGE}\n`);
	process.exit(1);
}

/** The flags and the directory, or a stop with the usage. */
function parse() {
	try {
		return parseArgs({
			allowPositionals: true,
			options: {
				template: { type: "string", short: "t", default: "site" },
				help: { type: "boolean", short: "h", default: false },
			},
		});
	} catch (error) {
		return fail(error instanceof Error ? error.message : String(error));
	}
}

const { values, positionals } = parse();

if (values.help) {
	process.stdout.write(`${USAGE}\n`);
	process.exit(0);
}
const [directory] = positionals;
if (directory == null || positionals.length !== 1) {
	fail("Give one directory for the new app, such as `my-app`.");
}
if (!TEMPLATES.includes(values.template)) {
	fail(`There is no "${values.template}" template. Use ${TEMPLATES.join(" or ")}.`);
}

const target = path.resolve(directory);
if (existsSync(target) && readdirSync(target).length > 0) {
	fail(`${target} is not empty. Give a new directory or an empty one.`);
}

const templates = path.join(import.meta.dirname, "templates");
cpSync(path.join(templates, "base"), target, { recursive: true });
cpSync(path.join(templates, values.template), target, { recursive: true });
// Why `_gitignore`: npm leaves `.gitignore` out of a published package.
renameSync(path.join(target, "_gitignore"), path.join(target, ".gitignore"));

const packageFile = path.join(target, "package.json");
/** @type {{ name: string, dependencies: Record<string, string> }} */
// oxlint-disable-next-line typescript/no-unsafe-assignment -- the file is the template's own package.json, which this package ships.
const packageJson = JSON.parse(readFileSync(packageFile, "utf8"));
packageJson.name = path.basename(target);
// Why the version of this package: create-ebi and @ngrok/ebi release together with one version.
packageJson.dependencies["@ngrok/ebi"] = own.version;
writeFileSync(packageFile, `${JSON.stringify(packageJson, null, 2)}\n`);

const manager = process.env.npm_config_user_agent?.split("/")[0] ?? "pnpm";
const relative = path.relative(process.cwd(), target) || ".";
process.stdout.write(`Created a ${values.template} app in ${relative}.

Next:
  cd ${relative}
  ${manager} install
  ${manager} run dev

AGENTS.md tells an agent how to work in the app, and .mcp.json connects it to the ebi and mantle MCP servers.
`);
