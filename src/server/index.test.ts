// Why its own file, with no mock of `virtual:ebi/routes`: an import of the server entry must not need
// the ebi Vite plugin, as in a plain Node test that only uses `redirect`.
import { expect, it } from "vitest";

it("imports @ngrok/ebi/server with no Vite plugin", async () => {
	const { redirect } = await import("./index.js");

	expect(redirect("/next").status).toBe(302);
});
