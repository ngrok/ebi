import { describe, expect, it } from "vitest";

import { segmentHead } from "./head.ts";

describe("segmentHead", () => {
	const layout = [
		{ title: "Layout" },
		{ name: "Description", content: "Layout description" },
		{ property: "og:image", content: "/layout.png" },
		{ tagName: "link", rel: "canonical", href: "/layout" },
		{ tagName: "link", rel: "alternate", hrefLang: "de", href: "/de" },
	];
	const page = [
		{ title: "Default" },
		{ title: "Page" },
		{ property: "og:image", content: "/a.png" },
		{ property: "og:image", content: "/b.png" },
		{ tagName: "link", rel: "Canonical", href: "/page" },
		{ tagName: "link", rel: "alternate", type: "application/rss+xml", title: "RSS", href: "/feed" },
		{ itemProp: "price", content: "12" },
	];

	it("drops each layout tag that a deeper segment sets, by key and without case", () => {
		expect(segmentHead([layout, undefined, page], 0)).toStrictEqual([
			{ name: "Description", content: "Layout description" },
			{ tagName: "link", rel: "alternate", hrefLang: "de", href: "/de" },
		]);
	});

	it("keeps the last title of a segment, each repeated og:image, and a titled link as a link", () => {
		expect(segmentHead([layout, undefined, page], 2)).toStrictEqual(page.slice(1));
	});

	it("keeps a microdata tag that also has a property", () => {
		const scoped = { itemProp: "price", property: "product:price:amount", content: "12" };

		expect(
			segmentHead([[scoped], [{ property: "product:price:amount", content: "15" }]], 0),
		).toStrictEqual([scoped]);
	});

	it("drops a tag that shares any key with a deeper tag", () => {
		const both = { name: "description", property: "og:description", content: "Catalog" };

		expect(
			segmentHead([[both], [{ property: "og:description", content: "Page" }]], 0),
		).toStrictEqual([]);
	});

	it("keeps each tag of a layout when the segments below it do not render", () => {
		expect(segmentHead([layout], 0)).toStrictEqual(layout);
	});
});
