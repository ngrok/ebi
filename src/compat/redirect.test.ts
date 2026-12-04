import { describe, expect, it } from "vitest";

import { RELOAD_DOCUMENT_HEADER } from "../core/routes.js";
import { redirect, redirectDocument } from "./redirect.js";

describe("redirect", () => {
	it("keeps the headers of its init, as React Router's redirect does", () => {
		const response = redirect("/account", {
			headers: [
				["Set-Cookie", "session=abc; Path=/; HttpOnly"],
				["Set-Cookie", "flash=welcome; Path=/"],
			],
		});

		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe("/account");
		expect(response.headers.getSetCookie()).toStrictEqual([
			"session=abc; Path=/; HttpOnly",
			"flash=welcome; Path=/",
		]);
	});

	it("takes the status as a number or in its init", () => {
		expect(redirect("/a").status).toBe(302);
		expect(redirect("/a", 303).status).toBe(303);
		expect(redirect("/a", { status: 307 }).status).toBe(307);
	});

	it("keeps the status text of an init that is a `Response`", () => {
		const init = new Response(null, { status: 307, statusText: "Return Later" });

		expect(redirect("/a", init).statusText).toBe("Return Later");
	});

	it("sends its own location over a `Location` header of its init", () => {
		const response = redirect("/a", { headers: { Location: "/b" } });

		expect(response.headers.get("location")).toBe("/a");
	});
});

describe("redirectDocument", () => {
	it("asks for a document load, and keeps the headers of its init", () => {
		const response = redirectDocument("/login", {
			status: 303,
			headers: { "Set-Cookie": "session=; Max-Age=0; Path=/" },
		});

		expect(response.status).toBe(303);
		expect(response.headers.get(RELOAD_DOCUMENT_HEADER)).toBe("true");
		expect(response.headers.getSetCookie()).toStrictEqual(["session=; Max-Age=0; Path=/"]);
	});
});
