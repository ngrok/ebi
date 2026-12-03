import { describe, expect, it } from "vitest";

import { EbiError } from "./errors.js";
import { routeManifest, validateRoutes } from "./manifest.js";
import { layout, matchRoutes, route, segmentFile, staticPaths } from "./routes.js";

async function server() {
	return { default: null };
}

async function client() {
	return { default: null };
}

const routes = [
	layout("root", { server }, [
		route("home", "/", { server, prerender: true }),
		layout("shell", { server }, [
			route("endpoints", "/endpoints", { client, prerender: true, prefetch: () => undefined }),
			route("endpoint-new", "/endpoints/new", { client }),
			route("endpoint", "/endpoints/:endpointId", { client, prerender: true }),
		]),
	]),
];

describe("matchRoutes", () => {
	it("returns each layout, then the page, with the page's params only", () => {
		const matches = matchRoutes(routes, "/endpoints/ep_1");

		expect(matches?.map((match) => match.key)).toStrictEqual([
			"root",
			"shell",
			"endpoint@/endpoints/ep_1",
		]);
		expect(matches?.map((match) => match.params)).toStrictEqual([{}, {}, { endpointId: "ep_1" }]);
	});

	it("takes the first route in definition order when two patterns match", () => {
		expect(matchRoutes(routes, "/endpoints/new")?.at(-1)?.route.id).toBe("endpoint-new");
	});

	it("decodes a param", () => {
		expect(matchRoutes(routes, "/endpoints/a%20b")?.at(-1)?.params).toStrictEqual({
			endpointId: "a b",
		});
	});

	it("gives two URLs of one route two segment keys, and their layouts one key", () => {
		const first = matchRoutes(routes, "/endpoints/one")?.map((match) => match.key);
		const second = matchRoutes(routes, "/endpoints/two")?.map((match) => match.key);

		expect(first?.slice(0, 2)).toStrictEqual(second?.slice(0, 2));
		expect(first?.at(-1)).not.toBe(second?.at(-1));
	});

	it("returns undefined for a URL with no route", () => {
		expect(matchRoutes(routes, "/nope/deeper")).toBeUndefined();
	});
});

describe("staticPaths", () => {
	it("lists prerendered pages with no params", () => {
		expect(staticPaths(routes)).toStrictEqual(["/", "/endpoints"]);
	});
});

describe("segmentFile", () => {
	it("gives each key a different file name with no reserved URL character", () => {
		const directory = "/assets/ebi/build/";
		const one = segmentFile("endpoint@/endpoints/a", { directory });

		expect(one).not.toBe(segmentFile("endpoint@/endpoints/b", { directory }));
		expect(one.startsWith(directory)).toBe(true);
		expect(one.slice(directory.length)).not.toMatch(/[/?#%@]/u);
	});

	it("keeps a long key's file name under the file system limit, and unique", () => {
		// A real ngrok.com press-release path: its key encodes to more than 255 bytes.
		const path = `/press-releases/${"check-out-the-pitch-deck-".repeat(8)}`;
		const directory = "/assets/ebi/build/";
		const one = segmentFile(`routes${path}@${path}a`, { directory });
		const two = segmentFile(`routes${path}@${path}b`, { directory });

		expect(one.slice(directory.length).length).toBeLessThanOrEqual(255);
		expect(one).not.toBe(two);
	});
});

describe("validateRoutes", () => {
	it("names the route and the code of the first problem", () => {
		const bad = [layout("root", { server }, [route("home", "/", {})])];

		expect(() => {
			validateRoutes(bad);
		}).toThrow(
			expect.objectContaining({
				code: "EBI_ROUTE_NO_MODULE",
				message: expect.stringContaining("`home`"),
			}),
		);
	});

	it("rejects a duplicate id", () => {
		const bad = [route("a", "/a", { server }), route("a", "/b", { server })];

		expect(() => {
			validateRoutes(bad);
		}).toThrow(EbiError);
	});

	it("accepts a valid table", () => {
		expect(() => {
			validateRoutes(routes);
		}).not.toThrow();
	});
});

describe("routeManifest", () => {
	it("describes each route with its kind, parent, and params", () => {
		const manifest = routeManifest(routes);

		expect(manifest.find((item) => item.id === "endpoint")).toStrictEqual({
			id: "endpoint",
			path: "/endpoints/:endpointId",
			kind: "client",
			params: ["endpointId"],
			parent: "shell",
			prerender: true,
			prefetch: false,
		});
		expect(manifest.find((item) => item.id === "shell")?.kind).toBe("layout");
	});
});
