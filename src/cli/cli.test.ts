import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { parseSync } from "vite";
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

function routesFixture(body: string) {
	const directory = mkdtempSync(path.join(tmpdir(), "ebi-cli-"));
	const file = path.join(directory, "routes.ts");
	const core = path.resolve(import.meta.dirname, "../core/routes.ts");
	writeFileSync(file, `import { layout, route } from ${JSON.stringify(core)};\n${body}`);
	return { directory, file };
}

describe("ebi match", () => {
	it("prints each segment that renders a URL, with its key and params", async () => {
		const { file } = routesFixture(`export default [
	layout("root", { server: () => import("./app/root.tsx") }, [
		route("item", "/items/:itemId", { client: () => import("./app/item.tsx") }),
	]),
];
`);
		const { code, out } = await run(["match", "/items/it_1?tab=logs", "--routes", file, "--json"]);

		expect(code).toBe(0);
		expect(JSON.parse(out)).toStrictEqual([
			{ id: "root", key: "root", params: {} },
			{ id: "item", key: "item@/items/it_1", params: { itemId: "it_1" } },
		]);
	});

	it("fails with EBI_NOT_FOUND for a URL that no route matches", async () => {
		const { file } = routesFixture(
			`export default [route("home", "/", { server: () => import("./home.tsx") })];\n`,
		);
		const { code, out } = await run(["match", "/nope", "--routes", file, "--json"]);

		expect(code).toBe(1);
		expect(JSON.parse(out)).toStrictEqual({ error: "EBI_NOT_FOUND", url: "/nope" });
	});
});

describe("ebi add route", () => {
	it("adds a route to the named layout, keeps the file's comments, and writes a module that loads", async () => {
		const { directory, file } = routesFixture(`export default [
	// The site shell.
	layout("root", { server: () => import("./app/root.tsx") }, [
		route("home", "/", { server: () => import("./app/home.tsx") }),
	]),
	layout("docs", { server: () => import("./app/docs.tsx") }, [
		route("intro", "/docs", { server: () => import("./app/intro.tsx") }),
	]),
];
`);
		const { code } = await run([
			"add",
			"route",
			"page",
			"/docs/:slug",
			"--parent",
			"docs",
			"--routes",
			file,
		]);

		expect(code).toBe(0);
		expect(readFileSync(file, "utf8")).toContain("// The site shell.");

		const manifest = await run(["routes", file, "--json"]);

		expect(JSON.parse(manifest.out)).toContainEqual(
			expect.objectContaining({
				id: "page",
				path: "/docs/:slug",
				kind: "server",
				parent: "docs",
				params: ["slug"],
			}),
		);
		expect(readFileSync(path.join(directory, "app/page.tsx"), "utf8")).toContain(
			"loaderData.params.slug",
		);
	});

	it("adds a client route after a trailing comma and into an empty layout", async () => {
		const { directory, file } = routesFixture(`export default [
	layout("root", { server: () => import("./app/root.tsx") }, []),
];
`);
		await run(["add", "route", "a", "/a", "--client", "--routes", file]);
		const { code } = await run(["add", "route", "b", "/b", "--client", "--routes", file]);

		expect(code).toBe(0);

		const manifest = await run(["routes", file, "--json"]);

		expect((JSON.parse(manifest.out) as { id: string }[]).map((item) => item.id)).toStrictEqual([
			"root",
			"a",
			"b",
		]);
		expect(readFileSync(path.join(directory, "app/b.tsx"), "utf8")).not.toContain("loader");
	});

	it("adds a route to a typed routes file that exports a name, with no layout", async () => {
		const { file } = routesFixture(`const routes = [
	route("home", "/", { server: () => import("./app/home.tsx") }),
] as const;
export default routes;
`);
		const { code } = await run(["add", "route", "about", "/about", "--routes", file]);

		expect(code).toBe(0);

		const manifest = await run(["routes", file, "--json"]);

		expect((JSON.parse(manifest.out) as { id: string }[]).map((item) => item.id)).toStrictEqual([
			"home",
			"about",
		]);
	});

	it("writes a module that parses for a numeric id and a hyphenated param", async () => {
		const { directory, file } = routesFixture(
			`export default [route("home", "/", { server: () => import("./app/home.tsx") })];\n`,
		);
		const { code } = await run(["add", "route", "404", "/items/:item-id", "--routes", file]);

		expect(code).toBe(0);

		const source = readFileSync(path.join(directory, "app/404.tsx"), "utf8");

		expect(parseSync("404.tsx", source).errors).toStrictEqual([]);
		expect(source).toContain('loaderData.params["item-id"]');
	});

	it("accepts a dotted id and refuses a relative path with EBI_CLI_INVALID_ROUTE", async () => {
		const { directory, file } = routesFixture(
			`export default [route("home", "/", { server: () => import("./app/home.tsx") })];\n`,
		);

		await expect(
			run(["add", "route", "docs.v2", "/docs", "--routes", file]),
		).resolves.toMatchObject({
			code: 0,
		});
		expect(readFileSync(path.join(directory, "app/docs.v2.tsx"), "utf8")).toContain("DocsV2");
		await expect(run(["add", "route", "sales", "sales", "--routes", file])).rejects.toMatchObject({
			code: "EBI_CLI_INVALID_ROUTE",
		});
	});

	it("refuses a duplicate id and leaves routes.ts as it was", async () => {
		const { file } = routesFixture(
			`export default [route("home", "/", { server: () => import("./home.tsx") })];\n`,
		);
		const before = readFileSync(file, "utf8");

		await expect(run(["add", "route", "home", "/home", "--routes", file])).rejects.toMatchObject({
			code: "EBI_ROUTE_DUPLICATE_ID",
		});
		expect(readFileSync(file, "utf8")).toBe(before);
	});
});
