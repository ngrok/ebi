// Checks a real Vercel deploy of the `site-vercel` fixture: the CDN serves the static pages and the
// segment files, and the function streams a PPR page and runs a form action.
// Usage: node test/vercel-deploy.ts <deploy URL>
// It reads the segment directory from the local `.vercel/output`, so run it after the build that it
// deployed. `VERCEL_AUTOMATION_BYPASS_SECRET` passes Vercel's deployment protection, if the project has it.
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { fixturesDirectory } from "./harness.ts";

const [base] = process.argv.slice(2);
if (base == null) {
	throw new Error("Usage: node test/vercel-deploy.ts <deploy URL>");
}
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const headers: Record<string, string> =
	bypass == null || bypass === "" ? {} : { "x-vercel-protection-bypass": bypass };
const [buildId] = readdirSync(
	join(fixturesDirectory, "site-vercel", ".vercel", "output", "static", "assets", "ebi"),
);

const failures: string[] = [];
function check(name: string, actual: unknown, expected: unknown): void {
	const pass =
		expected instanceof RegExp ? expected.test(String(actual)) : Object.is(actual, expected);
	process.stdout.write(`${pass ? "ok  " : "FAIL"} ${name}: ${String(actual).slice(0, 100)}\n`);
	if (!pass) {
		failures.push(name);
	}
}

async function get(path: string, init: RequestInit = {}): Promise<Response> {
	return fetch(new URL(path, base), {
		redirect: "manual",
		...init,
		headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
	});
}

const page = await get("/about");
check("static page status", page.status, 200);
check("static page cache", page.headers.get("cache-control"), "public, max-age=0, must-revalidate");
check("static page body", (await page.text()).includes("<h1>About</h1>"), true);

const segment = await get(`/assets/ebi/${buildId ?? ""}/about~40~2Fabout.rsc`);
check("segment status", segment.status, 200);
check("segment cache", segment.headers.get("cache-control"), /immutable/u);
await segment.arrayBuffer();

const ppr = await get("/pricing", { headers: { "x-region": "eu" } });
check("PPR status", ppr.status, 200);
check("PPR from the shell", ppr.headers.get("x-ebi"), "ppr");
check("PPR hole", await ppr.text(), /Prices for (?:<!-- -->)?eu/u);

const action = await get("/contact", {
	method: "POST",
	headers: { origin: new URL(base).origin },
	body: new URLSearchParams({ email: "a@example.com" }),
});
check("action status", action.status, 303);
check("action redirect", action.headers.get("location"), "/thanks");

if (failures.length > 0) {
	throw new Error(
		`The Vercel deploy failed ${String(failures.length)} checks: ${failures.join(", ")}`,
	);
}
