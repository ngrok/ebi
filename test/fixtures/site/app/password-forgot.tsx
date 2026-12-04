/**
 * Sets the reset cookie with no `Path` and goes on to the reset page, as a reset link does. The other
 * cookies check each rule of a payload's cookie path.
 */
export function loader(): Response {
	const headers = new Headers({ location: "/password/reset" });
	for (const cookie of [
		"reset=1",
		"relative=1; Path=relative",
		"__Host-id=1; Secure",
		"own=1; Path=/",
	]) {
		headers.append("set-cookie", cookie);
	}
	return new Response(null, { status: 302, headers });
}

export default function PasswordForgot(): null {
	return null;
}
