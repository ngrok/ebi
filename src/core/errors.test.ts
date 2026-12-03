import { describe, expect, it } from "vitest";

import { EbiError, errors, overlayMessage, setErrorCatalog } from "./errors.ts";

// Why one order: the catalog is module state. The browser never sets it, so the first checks run
// as the browser does, and the last one sets it as the server does.
describe("an EbiError", () => {
	it("carries only the code and the detail in the browser, which has no catalog", () => {
		const error = new EbiError({ code: "EBI_NO_ROUTER", detail: "hook `useLocation`" });

		expect(error.message).toBe(
			"EBI_NO_ROUTER (hook `useLocation`). Run `ebi explain EBI_NO_ROUTER` for the cause and the fix.",
		);
		expect(error.fix).toBeUndefined();
	});

	it("gets its cause and fix back from the catalog in the dev overlay", () => {
		const { message } = new EbiError({ code: "EBI_NO_ROUTER", detail: "hook `useLocation`" });

		expect(overlayMessage(message)).toBe(
			[
				`EBI_NO_ROUTER: ${errors.EBI_NO_ROUTER.cause} (hook \`useLocation\`)`,
				`Fix: ${errors.EBI_NO_ROUTER.fix}`,
				"Run `ebi explain EBI_NO_ROUTER` for more.",
			].join("\n\n"),
		);
	});

	it("carries the cause and the fix where the catalog is set", () => {
		setErrorCatalog(errors);
		const error = new EbiError({ code: "EBI_NOT_FOUND", detail: "/nope" });

		expect(error.message).toBe(
			`EBI_NOT_FOUND: ${errors.EBI_NOT_FOUND.cause} (/nope) Fix: ${errors.EBI_NOT_FOUND.fix}`,
		);
		expect(error.fix).toBe(errors.EBI_NOT_FOUND.fix);
		expect(error).toBeInstanceOf(EbiError);
	});
});
