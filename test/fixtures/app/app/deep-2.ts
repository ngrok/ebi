import { levelThree } from "./deep-3.ts";

/** The second chunk of the chain. */
export function levelTwo(): string {
	return `two ${levelThree()}`;
}
