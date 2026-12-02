// Measures the app fixture against its React Router 8 twin in a real browser: JavaScript per page,
// navigation latency cold and after a hover prefetch, and the requests that each navigation makes.
// Run `pnpm run build` first.
//
//   node ./test/bench.ts [--rounds 5] [--slow] [--json <file>]
//
// `--slow` emulates a mobile device: 150 ms round trip, 1.6 Mbps down, and a 4x slower CPU.
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";

import { chromium } from "playwright";
import type { Browser, Page } from "playwright";

import { buildFixture, serveFixture } from "./harness.ts";

const { values } = parseArgs({
	options: {
		rounds: { type: "string", default: "5" },
		slow: { type: "boolean", default: false },
		json: { type: "string" },
	},
});
const rounds = Number(values.rounds);

type Variant = { name: string; fixture: string };
const variants: Variant[] = [
	{ name: "ebi", fixture: "app" },
	{ name: "react-router 8", fixture: "app-rr8" },
];

type Sample = {
	variant: string;
	jsGzipBytes: number;
	coldMs: number;
	coldRequests: number;
	prefetchedMs: number;
	prefetchedRequests: number;
};

async function openPage(
	browser: Browser,
	url: string,
): Promise<{ page: Page; requests: string[]; scripts: Buffer[] }> {
	const context = await browser.newContext({ viewport: { width: 1350, height: 900 } });
	const page = await context.newPage();
	if (values.slow) {
		const cdp = await context.newCDPSession(page);
		await cdp.send("Network.emulateNetworkConditions", {
			offline: false,
			latency: 150,
			downloadThroughput: (1.6 * 1024 * 1024) / 8,
			uploadThroughput: (750 * 1024) / 8,
		});
		await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
	}
	const origin = new URL(url).origin;
	const requests: string[] = [];
	const scripts: Buffer[] = [];
	page.on("request", (request) => {
		const target = new URL(request.url());
		if (target.origin === origin) {
			requests.push(target.pathname + target.search);
		}
	});
	page.on("response", (response) => {
		if (response.request().resourceType() === "script") {
			response.body().then(
				(body) => scripts.push(body),
				() => null,
			);
		}
	});
	await page.goto(url, { waitUntil: "networkidle" });
	return { page, requests, scripts };
}

/** Clicks a link and resolves with the time until the target's heading shows, from inside the page. */
async function timeClick(page: Page, href: string, selector: string): Promise<number> {
	return page.evaluate(
		async ({ target, wanted }) =>
			new Promise<number>((resolve) => {
				const start = performance.now();
				const observer = new MutationObserver(() => {
					if (document.querySelector(wanted) != null) {
						observer.disconnect();
						resolve(performance.now() - start);
					}
				});
				observer.observe(document.body, { childList: true, subtree: true, characterData: true });
				document.querySelector<HTMLAnchorElement>(`a[href="${target}"]`)?.click();
			}),
		{ target: href, wanted: selector },
	);
}

async function measure(browser: Browser, variant: Variant, url: string): Promise<Sample> {
	const target = "/endpoints/ep_0003";
	const done = "#endpoint";
	// Cold: click with no hover, so nothing was prefetched.
	const cold = await openPage(browser, `${url}/endpoints`);
	const jsGzipBytes = cold.scripts.reduce((sum, body) => sum + gzipSync(body).length, 0);
	let start = cold.requests.length;
	const coldMs = await timeClick(cold.page, target, done);
	await cold.page.waitForLoadState("networkidle");
	const coldRequests = cold.requests.length - start;
	await cold.page.context().close();
	// Prefetched: hover first, as a person does, and wait for the prefetch to settle.
	const warm = await openPage(browser, `${url}/endpoints`);
	await warm.page.hover(`a[href="${target}"]`);
	await warm.page.waitForTimeout(values.slow ? 1500 : 300);
	await warm.page.waitForLoadState("networkidle");
	start = warm.requests.length;
	const prefetchedMs = await timeClick(warm.page, target, done);
	await warm.page.waitForLoadState("networkidle");
	const prefetchedRequests = warm.requests.length - start;
	await warm.page.context().close();
	return {
		variant: variant.name,
		jsGzipBytes,
		coldMs,
		coldRequests,
		prefetchedMs,
		prefetchedRequests,
	};
}

function median(numbers: number[]): number {
	const sorted = numbers.toSorted((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

for (const variant of variants) {
	// oxlint-disable-next-line no-await-in-loop -- the builds prerender in this process, one at a time.
	await buildFixture(variant.fixture);
}
const served = await Promise.all(variants.map(async (variant) => serveFixture(variant.fixture)));
const browser = await chromium.launch(
	process.env.EBI_CHROME == null ? {} : { executablePath: process.env.EBI_CHROME },
);
const samples: Sample[] = [];
try {
	for (let round = 0; round < rounds; round += 1) {
		for (const [index, variant] of variants.entries()) {
			// oxlint-disable-next-line no-await-in-loop -- one page at a time, so the variants share no CPU.
			samples.push(await measure(browser, variant, served[index]?.url ?? ""));
		}
	}
} finally {
	await browser.close();
	for (const server of served) {
		server.close();
	}
}

const rows = variants.map((variant) => {
	const own = samples.filter((sample) => sample.variant === variant.name);
	const pick = (key: keyof Omit<Sample, "variant">): number =>
		median(own.map((sample) => sample[key]));
	return {
		variant: variant.name,
		jsGzipKB: Math.round(pick("jsGzipBytes") / 102.4) / 10,
		coldMs: Math.round(pick("coldMs")),
		coldRequests: pick("coldRequests"),
		prefetchedMs: Math.round(pick("prefetchedMs")),
		prefetchedRequests: pick("prefetchedRequests"),
	};
});
process.stdout.write(
	[
		`App fixture, ${values.slow ? "mobile (slow)" : "desktop"}, median of ${rounds} rounds`,
		"",
		"| Variant | JS (gzip) | Cold nav | Requests | Prefetched nav | Requests |",
		"| --- | ---: | ---: | ---: | ---: | ---: |",
		...rows.map(
			(row) =>
				`| ${row.variant} | ${row.jsGzipKB} KB | ${row.coldMs} ms | ${row.coldRequests} | ${row.prefetchedMs} ms | ${row.prefetchedRequests} |`,
		),
		"",
	].join("\n"),
);
if (values.json != null) {
	writeFileSync(values.json, JSON.stringify({ slow: values.slow, rounds, rows, samples }, null, 2));
}
