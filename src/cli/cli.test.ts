import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { main } from "./cli.js";

async function run(argv: string[]) {
	let out = "";
	const code = await main(argv, (text) => {
		out += text;
	});
	return { code, out };
}

describe("ebi explain", () => {
	it("prints the cause and the fix of a code as JSON", async () => {
		const { code, out } = await run(["explain", "EBI_NOT_FOUND", "--json"]);

		expect(code).toBe(0);
		expect(JSON.parse(out)).toMatchObject({
			code: "EBI_NOT_FOUND",
			fix: expect.stringContaining("ebi routes"),
		});
	});

	it("fails for an unknown code", async () => {
		const { code, out } = await run(["explain", "EBI_NOPE", "--json"]);

		expect(code).toBe(1);
		expect(JSON.parse(out)).toStrictEqual({ error: "unknown code", code: "EBI_NOPE" });
	});
});

describe("ebi routes", () => {
	it("prints the manifest of a TypeScript routes file without loading its route modules", async () => {
		const directory = mkdtempSync(path.join(tmpdir(), "ebi-cli-"));
		const file = path.join(directory, "routes.ts");
		const core = path.resolve(import.meta.dirname, "../core/routes.ts");
		writeFileSync(
			file,
			`import { layout, route } from ${JSON.stringify(core)};
export default [
	layout("root", { server: () => import("./missing-root.tsx") }, [
		route("item", "/items/:itemId", { client: () => import("./missing-item.tsx"), prerender: true }),
	]),
];
`,
		);
		const { code, out } = await run(["routes", file, "--json"]);

		expect(code).toBe(0);
		expect(JSON.parse(out)).toMatchObject([
			{ id: "root", kind: "layout", parent: null },
			{ id: "item", kind: "client", params: ["itemId"], parent: "root", prerender: true },
		]);
	});
});
