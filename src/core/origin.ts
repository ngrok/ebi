import { EbiError } from "./errors.js";

/** A host with an optional port, such as `example.com`, `bücher.example:8443`, or `[::1]`. */
const HOST_ENTRY = /^(?:\*\.)?(?:[^\s/?#@:[\]\\]+|\[[\da-f:.]+\])(?::\d{1,5})?$/iu;

/**
 * Throws `EBI_ACTION_ORIGIN_ENTRY` for an entry of `allowedActionOrigins` that is not a host. Why:
 * the parser would read `https://example.com` as a host named `https`, and `example.com/app` as all
 * of `example.com`, so a typo would allow other hosts than the app means.
 *
 * @example
 * assertAllowedOrigins(["example.com", "*.previews.example.com"]); // ok
 * assertAllowedOrigins(["https://example.com"]); // throws EBI_ACTION_ORIGIN_ENTRY
 */
export function assertAllowedOrigins(entries: readonly string[]): void {
	for (const entry of entries) {
		if (!HOST_ENTRY.test(entry) || URL.parse(`http://${entry.replace(/^\*\./u, "")}`) == null) {
			throw new EbiError({ code: "EBI_ACTION_ORIGIN_ENTRY", detail: JSON.stringify(entry) });
		}
	}
}

/**
 * Whether a request that runs an action comes from a page of the app: its `Origin` is the
 * request's origin (scheme, host, and port), or its host matches an entry of `allowed`. An entry is
 * a host, such as `example.com`, or a wildcard for one label, such as `*.previews.example.com`. The
 * same rule as React Router's `allowedActionOrigins`.
 *
 * Why the whole origin: an `http:` page of the same host must not post to an `https:` app. Behind a
 * proxy that ends TLS, the host gives the public scheme (app-server's `trustForwardedProto`), or the
 * app lists its public host in `allowed`. Why no `Origin` fails: each browser sends it on a `POST`,
 * so a request without it is not from a form of the app. `Origin: null`, from a sandboxed frame, a
 * `file:` page, or a `no-referrer` policy, fails too.
 *
 * @example
 * isAllowedOrigin({ origin: "https://example.com", url: new URL("https://example.com/a"), allowed: [] }); // => true
 * isAllowedOrigin({ origin: "https://evil.com", url: new URL("https://example.com/a"), allowed: [] }); // => false
 */
export function isAllowedOrigin({
	origin,
	url,
	allowed,
}: {
	origin: string | null;
	url: URL;
	allowed: readonly string[];
}): boolean {
	const parsed = origin == null ? null : URL.parse(origin);
	if (parsed == null || parsed.host === "") {
		return false;
	}
	if (parsed.origin === url.origin) {
		return true;
	}
	return allowed.some((entry) => {
		const wildcard = entry.startsWith("*.");
		// Why parse the entry: the browser sends the host in one form (lowercase, punycode, the
		// shortest IPv6, no default port), and an entry may be written in another. Why the origin's
		// scheme: it decides the default port, such as 443 for `https:`.
		const host = URL.parse(`${parsed.protocol}//${wildcard ? entry.slice(2) : entry}`)?.host;
		if (host == null) {
			return false;
		}
		if (!wildcard) {
			return host === parsed.host;
		}
		const label = parsed.host.slice(0, -(host.length + 1));
		return parsed.host.endsWith(`.${host}`) && label !== "" && !label.includes(".");
	});
}
