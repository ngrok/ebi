// Types of the virtual modules that the ebi Vite plugin serves.
declare module "virtual:ebi/routes" {
	const routes: import("./core/routes.js").RouteDef[];
	export default routes;
	/** An optional handler for `/api/*` requests, exported from the app's routes file. */
	export const api: ((request: Request) => Promise<Response | null>) | undefined;
}

declare module "virtual:ebi/ppr-manifest" {
	const manifest: Record<string, { prelude: string; postponed: string }>;
	export default manifest;
}
