"use client";
import type { ReactNode } from "react";

/** A client page with no boundary: its search error renders the outer layout's boundary. */
export default function FallbackClient(): ReactNode {
	return <h1>Client page</h1>;
}
