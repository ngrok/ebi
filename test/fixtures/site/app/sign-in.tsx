// Sends the visitor to a login page on another origin, as ngrok's dashboard sends it to its auth host.
import { redirect } from "../../../../dist/server/index.js";

const login = "https://login.example.test/";

export async function loader(): Promise<Response> {
	return redirect(login);
}

export async function action(): Promise<Response> {
	return redirect(login, 303);
}

export default function SignIn(): null {
	return null;
}
