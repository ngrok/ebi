import type { MetaDescriptor } from "./routes.js";

/**
 * The tags that a descriptor sets, so a deeper segment can replace it: the title, a `<meta>` by its
 * `name`, `property`, and `httpEquiv`, and the canonical link. HTML compares these without case.
 * None for a tag that each segment can add, such as an alternate link or an `itemProp`, which stays
 * in its microdata scope.
 */
export function headKeys(descriptor: MetaDescriptor): string[] {
	if (descriptor.tagName === "link") {
		const rel =
			typeof descriptor.rel === "string" ? descriptor.rel.toLowerCase().split(/\s+/u) : [];
		return rel.includes("canonical") ? ["link:canonical"] : [];
	}
	if (typeof descriptor.title === "string") {
		return ["title"];
	}
	// Why: a tag with `itemProp` renders in its microdata scope, so no other scope replaces it.
	if (descriptor.itemProp != null) {
		return [];
	}
	return ["name", "property", "httpEquiv"].flatMap((attribute) => {
		const value = descriptor[attribute];
		return typeof value === "string" ? [`${attribute}:${value.toLowerCase()}`] : [];
	});
}

/**
 * A tag of the whole document, which the router root renders: not a link with a `stylesheet` rel,
 * which keeps its place in the cascade, and not an `itemProp`, which keeps its microdata scope.
 */
export function isDocumentTag(descriptor: MetaDescriptor): boolean {
	return (
		descriptor.itemProp == null &&
		!(
			descriptor.tagName === "link" &&
			typeof descriptor.rel === "string" &&
			descriptor.rel.toLowerCase().split(/\s+/u).includes("stylesheet")
		)
	);
}

/** Keys that a page has once. Why not each key: a page can set `og:image` once for each image. */
const SINGLE = new Set(["title", "link:canonical"]);

/**
 * The head tags that the segment at `index` renders, from the `meta` of each segment that renders,
 * outer layout first. A deeper segment's tag replaces each tag that shares a key with it, so the
 * deepest title wins. Within one segment, the last title and the last canonical link win.
 */
export function segmentHead(
	lists: readonly (readonly MetaDescriptor[] | undefined)[],
	index: number,
): MetaDescriptor[] {
	const own = lists[index] ?? [];
	if (own.length === 0) {
		return [];
	}
	const deeper = new Set(
		lists.slice(index + 1).flatMap((list) => (list ?? []).flatMap((item) => headKeys(item))),
	);
	return own.filter((descriptor, at) => {
		const keys = headKeys(descriptor);
		if (keys.some((key) => deeper.has(key))) {
			return false;
		}
		const later = new Set(own.slice(at + 1).flatMap((item) => headKeys(item)));
		return !keys.some((key) => SINGLE.has(key) && later.has(key));
	});
}
