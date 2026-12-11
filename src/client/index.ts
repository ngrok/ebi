export { Link } from "./link.js";
export type { LinkProps } from "./link.js";
export { useBlocker } from "./blocker.js";
export type {
	//,
	Blocker,
	BlockerFunction,
} from "./blocker.js";
export {
	NavLink,
	Outlet,
	useActionData,
	useLoaderData,
	useLocation,
	useNavigate,
	useNavigation,
	useNonce,
	useOutlet,
	useOutletContext,
	useParams,
	usePrefetch,
	useRevalidator,
	useSearch,
	useSearchParams,
} from "./router.js";
export type { Revalidator } from "./router.js";
export { useRouteError } from "./route-error.js";
// Why from core: a server route's `meta` calls it, and an export of a `"use client"` module does
// not run on the server.
export { isRouteErrorResponse } from "../core/route-error.js";
