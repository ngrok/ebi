import type { StandardSchemaV1 } from "../../../../dist/core/index.js";

/** The endpoints page's search params: an optional region filter. */
export const regionSearch: StandardSchemaV1<{ region?: string }, { region: string | null }> = {
	"~standard": {
		version: 1,
		vendor: "fixture",
		validate: (value) => {
			const region =
				typeof value === "object" && value != null ? Reflect.get(value, "region") : null;
			if (typeof region !== "string") {
				return { value: { region: null } };
			}
			// A region the API does not know is a bad request.
			return ["us", "eu", "ap"].includes(region)
				? { value: { region } }
				: { issues: [{ message: `Unknown region ${region}` }] };
		},
	},
};
