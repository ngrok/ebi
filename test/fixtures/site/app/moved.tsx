// A page that moved: its loader redirects, so a client navigation follows it.
import { redirect } from "../../../../dist/compat/react-router.js";

export async function loader(): Promise<Response> {
	return redirect("/pricing");
}

export default function Moved(): null {
	return null;
}
