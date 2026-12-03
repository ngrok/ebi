import type { StandardSchemaV1 } from "../../../../dist/core/index.js";

/** The client page's search params: any value of `tab` except `bad`. */
export const tabSearch: StandardSchemaV1<{ tab?: string }, { tab: string | null }> = {
	"~standard": {
		version: 1,
		vendor: "fixture",
		validate: (value) => {
			const tab = typeof value === "object" && value != null ? Reflect.get(value, "tab") : null;
			if (tab === "bad") {
				return { issues: [{ message: "Bad tab" }] };
			}
			return { value: { tab: typeof tab === "string" ? tab : null } };
		},
	},
};
