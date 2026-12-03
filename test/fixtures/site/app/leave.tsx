// A loader that asks the router for a document load, as after a logout.
import { redirectDocument } from "../../../../dist/compat/react-router.js";

export async function loader(): Promise<Response> {
	return redirectDocument("/about");
}

export default function Leave(): null {
	return null;
}
