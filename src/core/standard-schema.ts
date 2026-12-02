// The Standard Schema interface (https://standardschema.dev), copied as its spec asks, so a route can
// validate search params with zod, valibot, arktype, or any other library that implements it, and
// ebi depends on none of them.

/** A schema of any library that implements Standard Schema v1. */
export type StandardSchemaV1<Input = unknown, Output = Input> = {
	readonly "~standard": StandardSchemaV1Props<Input, Output>;
};

type StandardSchemaV1Props<Input, Output> = {
	readonly version: 1;
	readonly vendor: string;
	readonly validate: (
		value: unknown,
	) => StandardSchemaV1Result<Output> | Promise<StandardSchemaV1Result<Output>>;
	readonly types?: { readonly input: Input; readonly output: Output } | undefined;
};

export type StandardSchemaV1Result<Output> =
	| { readonly value: Output; readonly issues?: undefined }
	| { readonly issues: readonly StandardSchemaV1Issue[] };

export type StandardSchemaV1Issue = {
	readonly message: string;
	readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
};

/** The input type of a schema: what a link may pass. */
export type InferInput<Schema> =
	Schema extends StandardSchemaV1<infer Input, unknown> ? Input : never;

/** The output type of a schema: what a page reads. */
export type InferOutput<Schema> =
	Schema extends StandardSchemaV1<unknown, infer Output> ? Output : never;
