import { beforeEach, describe, expect, it, vi } from "vitest";

// Why a fresh module in each case: the catalog that one case sets must not reach another.
beforeEach(() => {
	vi.resetModules();
});

describe("an EbiError", () => {
	it("carries only the code and the detail in the browser, which has no catalog", async () => {
		const { EbiError } = await import("./errors.ts");
		const error = new EbiError({ code: "EBI_NO_ROUTER", detail: "hook `useLocation`" });

		expect(error.message).toBe(
			"EBI_NO_ROUTER (hook `useLocation`). Run `ebi explain EBI_NO_ROUTER` for the cause and the fix.",
		);
		expect(error.fix).toBeUndefined();
	});

	it("carries the cause and the fix where the catalog is set", async () => {
		const { EbiError, errors, setErrorCatalog } = await import("./errors.ts");
		setErrorCatalog(errors);
		const error = new EbiError({ code: "EBI_NOT_FOUND", detail: "/nope" });

		expect(error.message).toBe(
			`EBI_NOT_FOUND: ${errors.EBI_NOT_FOUND.cause} (/nope) Fix: ${errors.EBI_NOT_FOUND.fix}`,
		);
		expect(error.fix).toBe(errors.EBI_NOT_FOUND.fix);
	});
});

describe("overlayMessage", () => {
	// Why this detail: it holds the text of both message shapes, ` Fix: ` and `).`.
	const detail = "hook ) failed. Fix: check provider";

	it.each([
		["the browser", false],
		["the server", true],
	])("lays out an EbiError from %s with the catalog's cause and fix", async (_where, server) => {
		const { EbiError, errors, overlayMessage, setErrorCatalog } = await import("./errors.ts");
		if (server) {
			setErrorCatalog(errors);
		}
		const { message } = new EbiError({ code: "EBI_NO_ROUTER", detail });

		expect(overlayMessage(message)).toBe(
			[
				`EBI_NO_ROUTER: ${errors.EBI_NO_ROUTER.cause} (${detail})`,
				`Fix: ${errors.EBI_NO_ROUTER.fix}`,
				"Run `ebi explain EBI_NO_ROUTER` for more.",
			].join("\n\n"),
		);
	});

	it("keeps a message that only starts with a code", async () => {
		const { overlayMessage } = await import("./errors.ts");

		expect(overlayMessage("EBI_NO_ROUTER while mounting Widget")).toBe(
			"EBI_NO_ROUTER while mounting Widget",
		);
	});
});
