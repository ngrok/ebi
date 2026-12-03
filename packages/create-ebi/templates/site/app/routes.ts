import { layout, route } from "@ngrok/ebi";

const routes = [
	layout("root", { server: () => import("./root.tsx") }, [
		route("home", "/", { server: () => import("./home.tsx"), prerender: true }),
		route("about", "/about", { server: () => import("./about.tsx"), prerender: true }),
		route("contact", "/contact", { server: () => import("./contact.tsx") }),
	]),
] as const;
export default routes;

declare module "@ngrok/ebi" {
	interface Register {
		routes: typeof routes;
	}
}
