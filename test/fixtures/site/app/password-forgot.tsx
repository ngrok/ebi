/** Sets the reset cookie with no `Path` and goes on to the reset page, as a reset link does. */
export function loader(): Response {
	return new Response(null, {
		status: 302,
		headers: { location: "/password/reset", "set-cookie": "reset=1" },
	});
}

export default function PasswordForgot(): null {
	return null;
}
