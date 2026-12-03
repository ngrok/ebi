import { levelTwo } from "./deep-2.ts";

/** The first chunk of the chain. */
export function levelOne(): string {
	return `one ${levelTwo()}`;
}
