import { describe, expect, it } from "vitest";

import { assertAllowedOrigins, isAllowedOrigin } from "./origin.js";

const url = new URL("https://app.example.com/contact");
const allowed = [
	"example.com",
	"*.previews.example.com",
	"BÜCHER.example",
	"[0:0:0:0:0:0:0:1]:8443",
];

function check(origin: string | null): boolean {
	return isAllowedOrigin({ origin, url, allowed });
}

describe("isAllowedOrigin", () => {
	it("accepts the request's own origin, and refuses its host with another scheme", () => {
		expect(check("https://app.example.com")).toBe(true);
		expect(check("http://app.example.com")).toBe(false);
	});

	it("refuses a missing, opaque, or malformed origin", () => {
		expect(check(null)).toBe(false);
		expect(check("null")).toBe(false);
		expect(check("not a url")).toBe(false);
	});

	it("compares the port and the whole host, not a suffix", () => {
		expect(check("https://app.example.com:8443")).toBe(false);
		expect(check("https://evil-app.example.com")).toBe(false);
		expect(check("https://app.example.com.evil.com")).toBe(false);
	});

	it("matches an entry with the default port of the origin's scheme", () => {
		const at443 = (origin: string): boolean =>
			isAllowedOrigin({ origin, url, allowed: ["public.example:443"] });

		expect(at443("https://public.example")).toBe(true);
		expect(at443("http://public.example")).toBe(false);
		expect(at443("http://public.example:443")).toBe(true);
	});

	it("accepts an exact entry, and a wildcard entry for one label only", () => {
		expect(check("https://example.com")).toBe(true);
		expect(check("https://pr-42.previews.example.com")).toBe(true);
		expect(check("https://a.b.previews.example.com")).toBe(false);
		expect(check("https://previews.example.com")).toBe(false);
		expect(check("https://pr-42.evilpreviews.example.com")).toBe(false);
	});

	it("matches an entry in another spelling of the same host", () => {
		expect(check("https://xn--bcher-kva.example")).toBe(true);
		expect(check("https://[::1]:8443")).toBe(true);
	});

	it("refuses an allowlist entry that is not a host, at setup", () => {
		expect(() => {
			assertAllowedOrigins(allowed);
		}).not.toThrow();

		for (const entry of ["https://example.com", "example.com/app", "user@example.com", "*.", ""]) {
			expect(() => {
				assertAllowedOrigins([entry]);
			}).toThrow("EBI_ACTION_ORIGIN_ENTRY");
		}
	});
});
