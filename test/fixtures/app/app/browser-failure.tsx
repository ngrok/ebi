"use client";
import type { ReactNode } from "react";

/** Fails in the browser, after the server rendered it, until a check turns it off. */
export function BrowserFailure(): ReactNode {
	if (typeof document !== "undefined" && Reflect.get(globalThis, "ebiReportWorks") !== true) {
		throw new Error("the report failed in the browser");
	}
	return null;
}

export function ReportError(): ReactNode {
	return <h1 id="report-error">Report unavailable</h1>;
}
