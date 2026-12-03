// Writes `dist/llms.txt`: the user guide and the error catalog in one file, for an agent that reads
// the installed package with no network. Why generated: the guide and the catalog are the sources,
// and a copy by hand would drift from them. `pnpm run build` runs it after tsdown.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import packageJson from "../package.json" with { type: "json" };
import { errors } from "../src/core/errors.ts";

const root = path.resolve(import.meta.dirname, "..");
const guide = path.join(root, "docs/guide");

/** The guide pages in the order that the guide's README lists them. */
function guidePages(): string[] {
	const index = readFileSync(path.join(guide, "README.md"), "utf8");
	return [...index.matchAll(/\]\(\.\/(?<page>[\w-]+\.md)\)/gu)].map(
		(match) => match.groups?.page ?? "",
	);
}

const REPO = "https://github.com/ngrok/ebi/blob/main";

/**
 * Moves each heading down one level, so a page's `#` title sits under the file's `#` title, and makes
 * each relative link absolute, because the file is read outside the repo.
 */
function nest(markdown: string): string {
	let fenced = false;
	return markdown
		.split("\n")
		.map((line) => {
			if (line.startsWith("```")) {
				fenced = !fenced;
			}
			if (fenced) {
				return line;
			}
			const linked = line
				.replaceAll("](./", `](${REPO}/docs/guide/`)
				.replaceAll("](../../", `](${REPO}/`);
			return linked.startsWith("#") ? `#${linked}` : linked;
		})
		.join("\n");
}

/** The whole file. */
export function renderLlms(): string {
	const pages = guidePages().map((page) =>
		nest(readFileSync(path.join(guide, page), "utf8").trim()),
	);
	const catalog = Object.entries(errors).map(
		([code, { cause, fix }]) => `- \`${code}\`: ${cause} Fix: ${fix}`,
	);
	return `# ebi ${packageJson.version}

> ${packageJson.description}

This file is the ebi guide and error catalog for the installed version. It matches this version's API, so it wins over what you remember of ebi. An ebi app is ESM only on Node.js 26 LTS: see "Rules for an agent that edits an ebi app" below. For UI, use mantle: its MCP server is https://mantle.ngrok.com/mcp, and its docs are node_modules/@ngrok/mantle/dist/llms.txt or https://mantle.ngrok.com/llms.txt.

${pages.join("\n\n")}

## Error codes

Each \`EbiError\` message starts with its code. \`ebi explain <code>\` prints the same entry.

${catalog.join("\n")}
`;
}

if (import.meta.main) {
	writeFileSync(path.join(root, "dist/llms.txt"), renderLlms());
}
