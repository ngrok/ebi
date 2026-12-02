import { describe, expect, it } from "vitest";

import { reachable, rootLayoutImport } from "./root-chunk.js";

describe("rootLayoutImport", () => {
	it("reads the server import of one top-level layout, under `satisfies`", () => {
		const code = `
			import { layout, route } from "@ngrok/ebi";
			export default [
				layout("root", { client: () => import("./other.tsx"), server: () => import("./app/root(1).tsx") }, [
					layout("shell", { server: () => import("./shell.tsx") }, []),
				]),
			] satisfies unknown[];
		`;

		expect(rootLayoutImport(code, "routes.ts")).toBe("./app/root(1).tsx");
	});

	it("gives none for two top-level routes, a page, or no default export", () => {
		const two = `export default [layout("a", { server: () => import("./a.tsx") }, []), layout("b", { server: () => import("./b.tsx") }, [])];`;
		const page = `export default [route("home", "/", { server: () => import("./home.tsx") })];`;

		expect(rootLayoutImport(two, "routes.ts")).toBeUndefined();
		expect(rootLayoutImport(page, "routes.ts")).toBeUndefined();
		expect(rootLayoutImport("export const routes = [];", "routes.ts")).toBeUndefined();
	});
});

describe("reachable", () => {
	it("follows imports from each root, through cycles, and skips modules that no root reaches", () => {
		const graph: Record<string, string[]> = {
			nav: ["icon", "react"],
			theme: ["react"],
			icon: ["nav"],
			page: ["chart"],
		};

		expect(reachable(["nav", "theme"], (id) => graph[id])).toStrictEqual(
			new Set(["theme", "react", "nav", "icon"]),
		);
	});
});
