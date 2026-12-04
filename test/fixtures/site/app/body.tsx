import type { ReactNode } from "react";

/** Reports the body that the action got: a form post's fields, or the raw bytes of another body. */
export async function action({
	request,
	formData,
}: {
	request: Request;
	formData: FormData;
}): Promise<string> {
	const bytes = new Uint8Array(await request.arrayBuffer());
	return `keys=${[...formData.keys()].join(",")} bytes=${bytes.join(",")}`;
}

export default function Body({ actionData }: { actionData?: string }): ReactNode {
	return (
		<>
			<h1>Body</h1>
			<p id="body">{actionData ?? "none"}</p>
		</>
	);
}
