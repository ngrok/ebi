// Keeps `dist/llms.txt` and the shipped skill in sync with the guide, the error catalog, and the MCP
// tools. A new page, code, or tool that they leave out fails here.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { renderLlms } from "../scripts/llms.ts";
import { errors } from "../src/core/errors.ts";

const root = path.resolve(import.meta.dirname, "..");
function read(file: string): string {
	return readFileSync(path.join(root, file), "utf8");
}

describe("llms.txt", () => {
	const text = renderLlms();

	it("has each guide page and each error code", () => {
		const pages = readdirSync(path.join(root, "docs/guide")).filter(
			(name) => name.endsWith(".md") && name !== "README.md",
		);
		const titles = pages.map((page) => read(`docs/guide/${page}`).split("\n")[0]?.slice(2) ?? "");

		expect(titles.filter((title) => !text.includes(`\n## ${title}\n`))).toStrictEqual([]);
		expect(Object.keys(errors).filter((code) => !text.includes(`\`${code}\``))).toStrictEqual([]);
	});

	it("has no relative link, because it is read outside the repo", () => {
		expect(text.match(/\]\(\.{1,2}\//gu)).toBeNull();
	});
});

describe("the ebi skill", () => {
	const skill = read("skills/ebi/SKILL.md");

	it("names each tool that `ebi mcp` serves", () => {
		const tools = [...read("src/cli/mcp.ts").matchAll(/^\t{3}name: "(?<name>\w+)",$/gmu)].map(
			(match) => match.groups?.name ?? "",
		);

		expect(tools.length).toBeGreaterThan(0);
		expect(tools.filter((tool) => !skill.includes(`| \`${tool}\``))).toStrictEqual([]);
	});

	it("has the frontmatter that agents load a skill by", () => {
		expect(skill).toMatch(/^---\nname: ebi\ndescription: .+\n---\n/u);
	});
});
