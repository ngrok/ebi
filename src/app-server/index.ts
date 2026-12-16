// The run side of the ebi adapter for `@ngrok/app-server`. The server entry that app-server
// generates calls `runtime` with the module `virtual:ebi/app-server`.
import type { FrameworkRuntime, Mode } from "@ngrok/app-server";

import { EbiError, errors, setErrorCatalog } from "../core/errors.js";

setErrorCatalog(errors);

/** What `virtual:ebi/app-server` exports. */
type EbiServerModule = {
	default: {
		fetch: (
			request: Request,
			context?: { nonce?: string | undefined; onError?: (error: unknown) => void },
		) => Promise<Response>;
	};
	/** The pages with a static HTML file in the client build. `undefined` in development. */
	prerenderedPaths?: readonly string[];
};

function isEbiServerModule(value: unknown): value is EbiServerModule {
	if (typeof value !== "object" || value == null || !("default" in value)) {
		return false;
	}
	const entry: unknown = value.default;
	return (
		typeof entry === "object" &&
		entry != null &&
		"fetch" in entry &&
		typeof entry.fetch === "function"
	);
}

/**
 * Makes the framework runtime of an ebi app for `@ngrok/app-server`.
 *
 * @example
 * const framework = runtime(await import("virtual:ebi/app-server"), { mode: "production" });
 */
export function runtime(serverModule: unknown, _options: { mode: Mode }): FrameworkRuntime {
	if (!isEbiServerModule(serverModule)) {
		throw new EbiError({ code: "EBI_APP_SERVER_MODULE", detail: "virtual:ebi/app-server" });
	}
	const { fetch } = serverModule.default;
	return {
		name: "ebi",
		// Why the nonce from the context: the rsc handler runs in another environment, so it gets the
		// nonce as an argument. Not `cspNonce()`: it reads request storage, which a host can lack.
		// Why `reportFrameworkError`: app-server's `errors()` sink reports each error with
		// `source: "framework"` when it comes, also on a 200 and after the answer starts. Why read it
		// now: a sub-app with its own `errors()` puts back the parent's reporter when it returns.
		fetch: async (request, context) => {
			const reportError = context.get("reportFrameworkError");
			return fetch(request, {
				nonce: context.get("cspNonce"),
				...(reportError != null && { onError: reportError }),
			});
		},
		// Why: navigation payloads are per user, so they get `Cache-Control: private`, and the trailing
		// slash plugin leaves their path as it is.
		isDataRequest: (pathname) => pathname === "/_ebi" || pathname.endsWith("/_ebi"),
		contentTypes: { ".rsc": "text/x-component" },
		...(serverModule.prerenderedPaths != null && {
			prerenderedPaths: serverModule.prerenderedPaths,
		}),
	};
}
