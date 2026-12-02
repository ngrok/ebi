// Core Web Vitals in the lab, for `test/bench.ts`. The browser runs `observeVitals` before the page's
// own scripts, and `readVitals` reads the result.
import type { Page } from "playwright";

/** One document load's Core Web Vitals, in milliseconds except `cls`. */
export type Vitals = {
	/** The navigation start to the first byte of the response. */
	ttfbMs: number;
	fcpMs: number;
	/** The last largest contentful paint before the first input. */
	lcpMs: number;
	/** The largest session window of layout shifts with no recent input, as Chrome computes CLS. */
	cls: number;
	/** The time over 50 ms of each long task that ends after FCP, as Lighthouse computes TBT. */
	tbtMs: number;
	/** The longest interaction on the page, from input to the next paint. 0 before the first input. */
	inpMs: number;
};

type Recorded = {
	fcp: number;
	lcp: number;
	cls: number;
	window: { value: number; first: number; last: number };
	longTasks: { start: number; duration: number }[];
	inp: number;
	inputSeen: boolean;
};

/** Runs in the page before its scripts. Why one function with no imports: Playwright sends its source. */
function observeVitals(): void {
	const recorded: Recorded = {
		fcp: 0,
		lcp: 0,
		cls: 0,
		window: { value: 0, first: 0, last: 0 },
		longTasks: [],
		inp: 0,
		inputSeen: false,
	};
	Reflect.set(globalThis, "__ebiVitals", recorded);
	function observe(type: string, onEntry: (entry: PerformanceEntry) => void): void {
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) {
				onEntry(entry);
			}
		}).observe({ type, buffered: true, ...(type === "event" && { durationThreshold: 16 }) });
	}
	observe("paint", (entry) => {
		if (entry.name === "first-contentful-paint") {
			recorded.fcp = entry.startTime;
		}
	});
	observe("largest-contentful-paint", (entry) => {
		if (!recorded.inputSeen) {
			recorded.lcp = entry.startTime;
		}
	});
	observe("layout-shift", (entry) => {
		const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
		if (shift.hadRecentInput) {
			return;
		}
		const session = recorded.window;
		// Why the gaps: Chrome starts a new session window after 1 s with no shift, or after 5 s in all.
		if (shift.startTime - session.last > 1000 || shift.startTime - session.first > 5000) {
			session.value = 0;
			session.first = shift.startTime;
		}
		session.value += shift.value;
		session.last = shift.startTime;
		recorded.cls = Math.max(recorded.cls, session.value);
	});
	observe("longtask", (entry) => {
		recorded.longTasks.push({ start: entry.startTime, duration: entry.duration });
	});
	// Why both types: `event` reports interactions of 16 ms and longer; `first-input` reports the first
	// one at any length.
	const onInteraction = (entry: PerformanceEntry): void => {
		recorded.inp = Math.max(recorded.inp, entry.duration);
	};
	observe("first-input", onInteraction);
	observe("event", (entry) => {
		if ((entry as PerformanceEntry & { interactionId: number }).interactionId > 0) {
			onInteraction(entry);
		}
	});
	addEventListener(
		"pointerdown",
		() => {
			recorded.inputSeen = true;
		},
		{ capture: true },
	);
}

/** Installs the observers in each page of the context's next document loads. */
export async function installVitals(page: Page): Promise<void> {
	await page.addInitScript(observeVitals);
}

/** Reads the vitals that the page recorded so far. */
export async function readVitals(page: Page): Promise<Vitals> {
	return page.evaluate(() => {
		const recorded = Reflect.get(globalThis, "__ebiVitals") as Recorded;
		const [navigation] = performance.getEntriesByType(
			"navigation",
		) as PerformanceNavigationTiming[];
		const tbtMs = recorded.longTasks
			.filter((task) => task.start + task.duration > recorded.fcp)
			.reduce((sum, task) => sum + Math.max(0, task.duration - 50), 0);
		return {
			ttfbMs: navigation?.responseStart ?? 0,
			fcpMs: recorded.fcp,
			lcpMs: recorded.lcp,
			cls: recorded.cls,
			tbtMs,
			inpMs: recorded.inp,
		};
	});
}
