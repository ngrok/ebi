import type { StandardSchemaV1 } from "../../../../dist/core/index.js";

/** Search params with an optional `tab`. Each other value than `all` is a bad request. */
export const tabSearch: StandardSchemaV1<{ tab?: string }, { tab: string | null }> = {
	"~standard": {
		version: 1,
		vendor: "fixture",
		validate: (value) => {
			const tab = typeof value === "object" && value != null ? Reflect.get(value, "tab") : null;
			if (typeof tab !== "string") {
				return { value: { tab: null } };
			}
			return tab === "all" ? { value: { tab } } : { issues: [{ message: `Unknown tab ${tab}` }] };
		},
	},
};
