// Types of the virtual modules that the ebi Vite plugin serves.
declare module "virtual:ebi/routes" {
	const routes: import("./core/routes.js").RouteDef[];
	export default routes;
	/** The URL directory of this build's segment files, such as `/assets/ebi/1a2b3c4d/`. */
	export const segmentDirectory: string;
	/** The `Origin` hosts besides the request's own that may run an action. */
	export const allowedActionOrigins: readonly string[];
	/** The routes file's `handleError` export. Only the rsc environment has it. */
	export const handleError: import("./core/routes.js").HandleError | undefined;
}

declare module "virtual:ebi/ppr-manifest" {
	const manifest: import("./server/entry.rsc.js").PprManifest;
	export default manifest;
}

/** The client build's files that a document preloads. Empty in development. */
declare module "virtual:ebi/preloads" {
	const preloads: import("./core/routes.js").Preloads;
	export default preloads;
}

/** TanStack Query when it is on, or `src/query/off.tsx` when it is off. See the `query` option of `ebi()`. */
declare module "virtual:ebi/query" {
	export {
		//,
		QueryClient,
		QueryClientProvider,
		useQueryClient,
	} from "@tanstack/react-query";
	/** The app's client factory from `ebi({ query: { client } })`, or ebi's default. */
	export function createQueryClient(): import("@tanstack/react-query").QueryClient;
}

/**
 * Whether the app's route table has a `dynamic` route. The `ebi()` Vite plugin defines it, so a
 * build of an app with none drops the router's hole code. Always `true` in development.
 */
declare const EBI_DYNAMIC_ROUTES: boolean;
