"use client";
import type { ReactNode } from "react";

/** One error object, as a module-level error is. The widget and its fallback both throw it. */
const failure = new Error("the widget and its fallback failed");

export function WidgetBoundary(): ReactNode {
	throw failure;
}

export function Widget(): ReactNode {
	throw failure;
}

/** A widget that throws `undefined` while it renders. */
export function VoidWidget(): ReactNode {
	// oxlint-disable-next-line no-throw-literal -- the case under test.
	throw undefined;
}
