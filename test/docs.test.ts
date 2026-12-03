// Keeps the guide and the README in sync with the API. Why a test and not a review rule: a rename in
// another PR breaks the docs with no edit to them, and only a check sees it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { parseSync, Visitor } from "vite";
import { describe, expect, it } from "vitest";

import packageJson from "../package.json" with { type: "json" };
import { isErrorCode } from "../src/core/errors.ts";

const root = path.resolve(import.meta.dirname, "..");
const guide = path.join(root, "docs/guide");
const pages = [
	path.join(root, "README.md"),
	...readdirSync(guide).map((name) => path.join(guide, name)),
].filter((file) => file.endsWith(".md"));

/** The source file of a package subpath, such as `@ngrok/ebi/client` → `src/client/index.ts`. */
function sourceOf(specifier: string): string | undefined {
	const subpath = `.${specifier.slice("@ngrok/ebi".length)}`;
	const exported: unknown = (packageJson.exports as Record<string, unknown>)[subpath];
	const built =
		typeof exported === "object" && exported != null && "import" in exported
			? String(exported.import)
			: undefined;
	if (built == null) {
		return undefined;
	}
	const base = path.join(root, built.replace(/^\.\/dist\//u, "src/").replace(/\.js$/u, ""));
	return [`${base}.ts`, `${base}.tsx`].find((file) => existsSync(file));
}

/** Each name that a module exports, types included. */
function exportsOf(file: string): Set<string> {
	const names = new Set<string>();
	const { program } = parseSync(file, readFileSync(file, "utf8"));
	new Visitor({
		ExportNamedDeclaration(node) {
			for (const specifier of node.specifiers) {
				if (specifier.exported.type === "Identifier") {
					names.add(specifier.exported.name);
				}
			}
			const declaration = node.declaration;
			if (declaration != null && "id" in declaration && declaration.id?.type === "Identifier") {
				names.add(declaration.id.name);
			}
			if (declaration?.type === "VariableDeclaration") {
				for (const declarator of declaration.declarations) {
					if (declarator.id.type === "Identifier") {
						names.add(declarator.id.name);
					}
				}
			}
		},
	}).visit(program);
	return names;
}

const IMPORT =
	/import\s+(?:type\s+)?\{(?<names>[^}]*)\}\s+from\s+"(?<specifier>@ngrok\/ebi(?:\/[\w/-]+)?)"/gu;

describe.each(pages.map((file) => [path.relative(root, file), file]))("%s", (_name, file) => {
	const text = readFileSync(file, "utf8");

	it("imports only names that the package exports", () => {
		const missing: string[] = [];
		for (const match of text.matchAll(IMPORT)) {
			const { names = "", specifier = "" } = match.groups ?? {};
			const source = sourceOf(specifier);
			const exported = source == null ? new Set<string>() : exportsOf(source);
			for (const name of names.split(",").map((part) => part.trim().replace(/^type\s+/u, ""))) {
				if (name !== "" && !exported.has(name.split(/\s+as\s+/u)[0] ?? name)) {
					missing.push(`${name} from ${specifier}`);
				}
			}
		}

		expect(missing).toStrictEqual([]);
	});

	it("names only error codes in the catalog", () => {
		const codes = [...new Set(text.match(/\bEBI_[A-Z_]+\b/gu))];

		expect(codes.filter((code) => !isErrorCode(code))).toStrictEqual([]);
	});

	it("links only to files that exist", () => {
		const links = [...text.matchAll(/\]\((?<target>\.{1,2}\/[^)#\s]+)/gu)].map(
			(match) => match.groups?.target ?? "",
		);

		expect(
			links.filter((target) => !existsSync(path.resolve(path.dirname(file), target))),
		).toStrictEqual([]);
	});
});
