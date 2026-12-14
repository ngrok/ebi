import { layout, resource, route } from "../../../dist/core/index.js";
import type { HandleError } from "../../../dist/core/index.js";
import {
	afterGateQuery,
	besideQuery,
	brokenQuery,
	heldQuery,
	hintQuery,
	lateQuery,
	lazyQuery,
	noPrefetch,
	plainQuery,
	shapeQuery,
	slowQuery,
	stuckQuery,
	tardyQuery,
	turnQuery,
	wardQuery,
	whereQuery,
} from "./app/queries.ts";
import { tabSearch } from "./app/search.ts";
import { capture } from "./app/tracker.ts";

export const handleError: HandleError = capture;

export default [
	resource("handled", "/handled", { server: () => import("./app/handled.ts") }),
	resource("gate-state", "/gate-state", { server: () => import("./app/gate-state.ts") }),
	// A root layout declares a query that misses its budget. One reader is under a boundary, and one
	// has no wait of its own.
	layout(
		"slow-root",
		{
			server: () => import("./app/slow-root.tsx"),
			prefetch: ({ prefetch }) => {
				prefetch(lateQuery);
			},
			queryTimeoutMs: 1,
		},
		[route("rooted", "/rooted", { server: () => import("./app/still.tsx") })],
	),
	// A root layout declares a query that fails after its budget, as a query does at its deadline.
	layout(
		"sunk-root",
		{
			server: () => import("./app/sunk-root.tsx"),
			prefetch: ({ prefetch }) => {
				prefetch(brokenQuery);
			},
			queryTimeoutMs: 1,
		},
		[route("sunk", "/sunk", { server: () => import("./app/still.tsx") })],
	),
	layout("root", { server: () => import("./app/root.tsx") }, [
		// A page with a loader and a query: the query must start before the loader ends.
		route("beside", "/beside", {
			server: () => import("./app/beside.tsx"),
			prefetch: ({ prefetch }) => {
				prefetch(besideQuery);
			},
		}),
		// Why outside `frame`: the root has no Suspense boundary, so the page's queries suspend the whole
		// document. The build has no HTML before the hole, so the page gets no shell.
		route("bare", "/bare", {
			client: () => import("./app/bare.tsx"),
			prefetch: ({ prefetch }) => {
				prefetch(slowQuery);
			},
			prerender: true,
		}),
		// The same, with a query that misses its budget: the document waits for the query.
		route("bare-late", "/bare-late", {
			client: () => import("./app/slow.tsx"),
			prefetch: ({ prefetch }) => {
				prefetch(tardyQuery);
			},
			queryTimeoutMs: 1,
			prerender: true,
		}),
		// The page's query fails after its budget, with no Suspense boundary above the page.
		route("late-fails", "/late-fails", {
			client: () => import("./app/fails.tsx"),
			prefetch: ({ prefetch }) => {
				prefetch(brokenQuery);
			},
			queryTimeoutMs: 1,
		}),
		// The page reads its late query with no wait of its own.
		route("plain-late", "/plain-late", {
			client: () => import("./app/plain-late.tsx"),
			prefetch: ({ prefetch }) => {
				prefetch(tardyQuery);
			},
			queryTimeoutMs: 1,
		}),
		// The same for a query that fails after its budget.
		route("plain-fails", "/plain-fails", {
			client: () => import("./app/plain-fails.tsx"),
			prefetch: ({ prefetch }) => {
				prefetch(brokenQuery);
			},
			queryTimeoutMs: 1,
		}),
		// The layout's query misses its budget, and the search params of its client page can be
		// invalid. The router then waits for the page's module before its first commit on a new server.
		layout(
			"lag",
			{
				server: () => import("./app/lag.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(lateQuery);
				},
				queryTimeoutMs: 1,
			},
			[route("lagged", "/lagged", { client: () => import("./app/calm.tsx"), search: tabSearch })],
		),
		// The layout's `prefetch` throws, and the action of its page throws too.
		layout(
			"sour",
			{
				server: () => import("./app/sour.tsx"),
				prefetch: () => {
					throw new Error("declaring queries failed");
				},
			},
			[route("soured", "/soured", { server: () => import("./app/acted.tsx") })],
		),
		// The same under a layout whose loader data one render uses up.
		layout("once", { server: () => import("./app/once.tsx") }, [
			route("once-late", "/once-late", {
				client: () => import("./app/slow.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(tardyQuery);
				},
				queryTimeoutMs: 1,
			}),
		]),
		// The layout's query answers in time, and the page's query misses its budget.
		layout(
			"desk",
			{
				server: () => import("./app/desk.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(whereQuery);
				},
			},
			[
				route("desk-late", "/desk-late", {
					client: () => import("./app/slow.tsx"),
					prefetch: ({ prefetch }) => {
						prefetch(tardyQuery);
					},
					queryTimeoutMs: 1,
				}),
			],
		),
		// The layout reads data of its own in a boundary beside its page, and the page declares a query.
		// Why the budget: the query can take 1 s, and it must answer inside its budget.
		layout("tally", { server: () => import("./app/tally.tsx") }, [
			route("tallied", "/tallied", {
				client: () => import("./app/tallied.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(turnQuery);
				},
				queryTimeoutMs: 5000,
				prerender: true,
			}),
		]),
		layout("frame", { server: () => import("./app/frame.tsx") }, [
			// The server sends this page's query as JSON text.
			route("plain", "/plain", {
				client: () => import("./app/plain.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(plainQuery);
				},
				prerender: true,
			}),
			// JSON does not hold this page's query data, so the server sends it as Flight data.
			route("probe", "/probe", {
				client: () => import("./app/probe.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(shapeQuery);
				},
				prerender: true,
			}),
			// The query misses the budget, so the server sends its promise, which only Flight can.
			route("late", "/late", {
				client: () => import("./app/late.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(slowQuery);
				},
				queryTimeoutMs: 1,
				prerender: true,
			}),
			// The data of the query holds a server component that asks for a preload.
			route("hinted", "/hinted", {
				client: () => import("./app/hinted.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(hintQuery);
				},
				prerender: true,
			}),
			// The page throws in the server's render of each request, with no Flight render to report it.
			route("breaks", "/breaks", {
				client: () => import("./app/breaks.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(plainQuery);
				},
				prerender: true,
			}),
			// The page's `prefetch` throws for each request. The build runs no `prefetch`.
			route("throws", "/throws", {
				client: () => import("./app/plain.tsx"),
				prefetch: () => {
					throw new Error("declaring queries failed");
				},
				prerender: true,
			}),
			// The layout's `prefetch` has no value, and the `prefetch` of its page throws for each
			// request. Why prerendered: a request then resumes the shell, and renders the document once.
			layout("ghost", { server: () => import("./app/ghost.tsx"), prefetch: noPrefetch }, [
				route("ghosted", "/ghosted", {
					client: () => import("./app/faulty.tsx"),
					prefetch: () => {
						throw new Error("declaring queries failed");
					},
					prerender: true,
				}),
			]),
			// The page's `prefetch` declares its query after a wait.
			route("deferred", "/deferred", {
				client: () => import("./app/deferred.tsx"),
				prefetch: async ({ prefetch }) => {
					await Promise.resolve();
					prefetch(whereQuery);
				},
			}),
			// The page's query never answers.
			route("stuck", "/stuck", {
				client: () => import("./app/stuck.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(stuckQuery);
				},
				queryTimeoutMs: 1,
			}),
			// The page's `prefetch` fails after a wait.
			route("refuses", "/refuses", {
				client: () => import("./app/plain.tsx"),
				prefetch: async () => {
					await Promise.resolve();
					throw new Error("declaring queries failed after a wait");
				},
			}),
			// A server page with its own tags, whose query misses the budget.
			route("tagged", "/tagged", {
				server: () => import("./app/tagged.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(slowQuery);
				},
				queryTimeoutMs: 1,
				prerender: true,
			}),
			// The layout has a link that is the canonical link and a stylesheet.
			layout("sheet", { server: () => import("./app/sheet.tsx") }, [
				route("sheeted", "/sheeted", {
					server: () => import("./app/sheeted.tsx"),
					prefetch: ({ prefetch }) => {
						prefetch(slowQuery);
					},
					queryTimeoutMs: 1,
					prerender: true,
				}),
			]),
			// A client layout declares the query, and its page is static. The data of the query must be
			// that of each request, not that of the build.
			layout(
				"account",
				{
					client: () => import("./app/account.tsx"),
					prefetch: ({ prefetch }) => {
						prefetch(whereQuery);
					},
				},
				[
					route("profile", "/profile", {
						server: () => import("./app/still.tsx"),
						prerender: true,
					}),
				],
			),
			// The same for a server layout, whose client component reads the query.
			layout(
				"team",
				{
					server: () => import("./app/team.tsx"),
					prefetch: ({ prefetch }) => {
						prefetch(whereQuery);
					},
				},
				[
					route("roster", "/roster", { server: () => import("./app/still.tsx"), prerender: true }),
					// The page's `prefetch` throws, and the page has its own error boundary.
					route("faulty", "/faulty", {
						client: () => import("./app/faulty.tsx"),
						prefetch: () => {
							throw new Error("declaring queries failed");
						},
					}),
					// The same for a server page.
					route("spoiled", "/spoiled", {
						server: () => import("./app/acted.tsx"),
						prefetch: () => {
							throw new Error("declaring queries failed");
						},
					}),
					// The page's loader throws a 404, and its `prefetch` throws if it runs.
					route("gone", "/gone", {
						server: () => import("./app/gone.tsx"),
						prefetch: () => {
							throw new Error("declaring queries failed");
						},
					}),
					// The page's action throws, and the page has its own error boundary.
					route("acted", "/acted", { server: () => import("./app/acted.tsx") }),
					// The page declares the query of its layout.
					route("twin", "/twin", {
						client: () => import("./app/deferred.tsx"),
						prefetch: ({ prefetch }) => {
							prefetch(whereQuery);
						},
					}),
					// The layout and the page each declare a query.
					route("member", "/member", {
						client: () => import("./app/member.tsx"),
						prefetch: ({ prefetch }) => {
							prefetch(plainQuery);
						},
						prerender: true,
					}),
					// A `dynamic` layout under the layout that declares the query: that layout is above the
					// hole, so it waits for its own query.
					layout("crypt", { server: () => import("./app/vault.tsx"), dynamic: true }, [
						route("crypted", "/crypt", {
							server: () => import("./app/still.tsx"),
							prerender: true,
						}),
					]),
				],
			),
		]),
		// This layout renders no outlet, so the page's queries make no hole and the page is static.
		layout("closed", { server: () => import("./app/closed.tsx") }, [
			route("shut", "/shut", {
				client: () => import("./app/plain.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(plainQuery);
				},
				prerender: true,
			}),
		]),
		// A `dynamic` session gate: the shell goes out before its loader runs.
		layout("gate", { server: () => import("./app/gate.tsx"), dynamic: true }, [
			route("gated", "/gated", { server: () => import("./app/gated.tsx"), prerender: true }),
			route("gated-client", "/gated/client", {
				client: () => import("./app/gated-client.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(plainQuery);
				},
				prerender: true,
			}),
			// A layout under the gate declares a query, and so does each of its pages. The gate must
			// not send their data to a visitor that it refuses.
			layout(
				"ward",
				{
					client: () => import("./app/ward.tsx"),
					prefetch: ({ prefetch }) => {
						prefetch(wardQuery);
					},
				},
				[
					route("warded", "/gated/ward", {
						client: () => import("./app/gated-client.tsx"),
						prefetch: ({ prefetch }) => {
							prefetch(plainQuery);
						},
						prerender: true,
					}),
					// The page's query ends after the gate's component rendered, inside its budget.
					route("ward-slow", "/gated/ward/slow", {
						client: () => import("./app/held.tsx"),
						prefetch: ({ prefetch }) => {
							prefetch(afterGateQuery);
						},
						queryTimeoutMs: 2000,
						prerender: true,
					}),
					// The page's query never answers, and it is late when the gate's loader ends.
					route("ward-held", "/gated/ward/held", {
						client: () => import("./app/held.tsx"),
						prefetch: ({ prefetch }) => {
							prefetch(heldQuery);
						},
						queryTimeoutMs: 1,
						prerender: true,
					}),
				],
			),
		]),
		// A `dynamic` layout declares a query. One page under it declares the same query, and one
		// declares a query that misses its budget.
		layout(
			"vault",
			{
				server: () => import("./app/vault.tsx"),
				dynamic: true,
				prefetch: ({ prefetch }) => {
					prefetch(whereQuery);
				},
			},
			[
				route("vault-twin", "/vault/twin", {
					client: () => import("./app/deferred.tsx"),
					prefetch: ({ prefetch }) => {
						prefetch(whereQuery);
					},
					prerender: true,
				}),
				route("vault-late", "/vault/late", {
					client: () => import("./app/plain-late.tsx"),
					prefetch: ({ prefetch }) => {
						prefetch(tardyQuery);
					},
					queryTimeoutMs: 1,
					prerender: true,
				}),
			],
		),
		// This layout reads `isPrerendering()`, so no request takes it from the build.
		layout("stage", { server: () => import("./app/stage.tsx") }, [
			route("staged", "/staged", {
				client: () => import("./app/plain.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(plainQuery);
				},
				prerender: true,
			}),
		]),
		// A client layout, a server layout, and a client page each have a rule for one element. The
		// page's rule must win in a document, as it does after a navigation.
		layout("tint", { client: () => import("./app/tint.tsx") }, [
			layout("wash", { server: () => import("./app/wash.tsx") }, [
				route("tone", "/tone", { client: () => import("./app/tone.tsx") }),
			]),
		]),
		// The page has a stylesheet, and the server waits for its query. The browser loads the page's
		// module with its client layout's, so before the server sends the page's styles.
		layout("vat", { client: () => import("./app/vat.tsx") }, [
			route("dyed", "/dyed", {
				client: () => import("./app/dyed.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(lazyQuery);
				},
				queryTimeoutMs: 2000,
				prerender: true,
			}),
		]),
		// The layout renders its outlet in a hole, so the page's styles arrive after the head.
		layout("veil", { server: () => import("./app/veil.tsx") }, [
			route("veiled", "/veiled", { client: () => import("./app/veiled.tsx"), prerender: true }),
		]),
	]),
];
