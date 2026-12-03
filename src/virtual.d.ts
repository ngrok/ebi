// Types of the virtual modules that the ebi Vite plugin serves.
declare module "virtual:ebi/routes" {
	const routes: import("./core/routes.js").RouteDef[];
	export default routes;
	/** An optional handler for `/api/*` requests, exported from the app's routes file. */
	export const api: ((request: Request) => Promise<Response | null>) | undefined;
	/** The URL directory of this build's segment files, such as `/assets/ebi/1a2b3c4d/`. */
	export const segmentDirectory: string;
	/** The `Origin` hosts besides the request's own that may run an action. */
	export const allowedActionOrigins: readonly string[];
}

declare module "virtual:ebi/ppr-manifest" {
	const manifest: import("./server/entry.rsc.js").PprManifest;
	export default manifest;
}
