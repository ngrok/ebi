"use client";
// The crumbs page's `handle`. A server route's `handle` must come from a `"use client"` module.
export const handle = { crumb: (): string => "Server crumb" };
