import { describe, expect, it } from "vitest";

import { segmentPreloads } from "./preload.js";

const assets = {
	clientEntryDeps: { js: ["/assets/entry.js", "/assets/router.js"] },
	clientReferenceDeps: {
		aa11: { js: ["/assets/clock.js", "/assets/router.js", "/assets/entry.js"] },
		bb22: { js: ["/assets/chart.js", "/assets/d3.js"] },
	},
};

function payload(text: string): Uint8Array {
	return new TextEncoder().encode(text);
}

describe("segmentPreloads", () => {
	it("maps each route to the chunks its import rows need, minus the entry's chunks", () => {
		const preloads = segmentPreloads(
			[
				{ routeId: "about", data: payload('1:I["aa11",[],"Clock",1]\n0:["$","$L1",null,{}]\n') },
				// A second segment of the same route adds its chunks; a text row that looks like an import does not.
				{
					routeId: "about",
					data: payload('2:I["bb22",[],"Chart",1]\n3:T20,1:I["cc33",[],"Fake",1]\n'),
				},
				// A row with an unknown key and a route with no new chunks leave nothing.
				{ routeId: "home", data: payload('1:I["zz99",[],"Gone",1]\n4:I["aa11",[],"Clock",1]\n') },
			],
			{
				...assets,
				clientReferenceDeps: { ...assets.clientReferenceDeps, aa11: { js: ["/assets/entry.js"] } },
			},
		);

		expect(preloads).toStrictEqual({
			chunks: ["/assets/chart.js", "/assets/d3.js"],
			routes: { about: [0, 1] },
		});
	});

	it("keeps a chunk that only a client reference needs", () => {
		expect(
			segmentPreloads([{ routeId: "about", data: payload('1:I["aa11",[],"Clock",1]\n') }], assets),
		).toStrictEqual({ chunks: ["/assets/clock.js"], routes: { about: [0] } });
	});

	it("writes a chunk that several routes share once", () => {
		const row = payload('1:I["bb22",[],"Chart",1]\n');
		const extra = payload('1:I["aa11",[],"Clock",1]\n2:I["bb22",[],"Chart",1]\n');

		expect(
			segmentPreloads(
				[
					{ routeId: "a", data: row },
					{ routeId: "b", data: extra },
				],
				assets,
			),
		).toStrictEqual({
			chunks: ["/assets/chart.js", "/assets/d3.js", "/assets/clock.js"],
			routes: { a: [0, 1], b: [2, 0, 1] },
		});
	});
});
