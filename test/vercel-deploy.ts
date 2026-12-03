// Checks a real Vercel deploy of the `site-vercel` fixture: the CDN serves the static pages and the
// segment files, and the function streams a PPR page and runs a form action.
// Usage: node test/vercel-deploy.ts <deploy URL>
// It reads the segment directory from the local `.vercel/output`, so run it after the build that it
// deployed. `VERCEL_AUTOMATION_BYPASS_SECRET` passes Vercel's deployment protection, if the project has it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { fixturesDirectory } from "./harness.ts";

const [base] = process.argv.slice(2);
if (base == null) {
	throw new Error("Usage: node test/vercel-deploy.ts <deploy URL>");
}
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const headers: Record<string, string> =
	bypass == null || bypass === "" ? {} : { "x-vercel-protection-bypass": bypass };
const segments = join(
	fixturesDirectory,
	"site-vercel",
	".vercel",
	"output",
	"static",
	"assets",
	"ebi",
);
const [buildId = ""] = readdirSync(segments);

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

// Why a request ID: app-server echoes it, and the CDN does not, so it tells the two apart.
const probeId = crypto.randomUUID();
const page = await get("/about", { headers: { "x-request-id": probeId } });
check("static page from the CDN", page.headers.get("x-request-id") !== probeId, true);
check("static page status", page.status, 200);
check("static page cache", page.headers.get("cache-control"), "public, max-age=0, must-revalidate");
const pageHtml = await page.text();
check("static page body", pageHtml.includes("<h1>About</h1>"), true);
// Why: a page that looks right but cannot load its browser entry does not hydrate or prefetch.
const entry = /import\("(?<src>\/[^"]+\.js)"\)/u.exec(pageHtml)?.groups?.src ?? "/missing-entry.js";
const entryScript = await get(entry);
check("browser entry status", entryScript.status, 200);
check("browser entry type", entryScript.headers.get("content-type"), /javascript/u);
check("browser entry cache", entryScript.headers.get("cache-control"), /immutable/u);

const segmentName = "about~40~2Fabout.rsc";
const segment = await get(`/assets/ebi/${buildId}/${segmentName}`, {
	headers: { "x-request-id": probeId },
});
check("segment from the CDN", segment.headers.get("x-request-id") !== probeId, true);
check("segment status", segment.status, 200);
check("segment cache", segment.headers.get("cache-control"), /immutable/u);
check(
	"segment bytes match the build",
	Buffer.from(await segment.arrayBuffer()).equals(
		readFileSync(join(segments, buildId, segmentName)),
	),
	true,
);

const ppr = await get("/pricing", {
	headers: { "x-region": "eu", "x-hole-delay": "1000", "x-request-id": probeId },
});
check("PPR status", ppr.status, 200);
check("PPR from the function", ppr.headers.get("x-request-id"), probeId);
check("PPR from the shell", ppr.headers.get("x-ebi"), "ppr");
const hole = /Prices for (?:<!-- -->)?eu/u;
const decoder = new TextDecoder();
let body = "";
let shellAt: number | undefined;
let holeAt: number | undefined;
for await (const chunk of ppr.body ?? []) {
	body += decoder.decode(chunk, { stream: true });
	shellAt ??= body.includes("Loading prices") ? performance.now() : undefined;
	holeAt ??= hole.test(body) ? performance.now() : undefined;
}
// Why a time: a buffered response gives the shell and the hole at once, in any split of chunks.
check("PPR shell streams before its hole (ms)", (holeAt ?? 0) - (shellAt ?? Infinity) > 800, true);
check("PPR hole", hole.test(body), true);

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
