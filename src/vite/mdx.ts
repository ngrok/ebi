// The `mdx()` Vite plugin. A `.mdx` file compiles to a server component, so its content ships no
// client JavaScript. Use it beside `ebi()` in the Vite config's `plugins`.
import path from "node:path";

import mdxRollup from "@mdx-js/rollup";
import type { Options } from "@mdx-js/rollup";
import remarkFrontmatter from "remark-frontmatter";
import remarkMdxFrontmatter from "remark-mdx-frontmatter";
import type { Plugin } from "vite";

/** The options of `mdx()`. */
export type MdxOptions = {
	/**
	 * A module whose default export maps MDX element names to components, such as
	 * `{ h1: Heading, Callout }`. A path relative to the Vite root. The map is a server module, so a
	 * component that needs the browser, such as one with state, needs `"use client"` in its own file.
	 */
	components?: string;
	/** remark plugins, after the frontmatter plugins that `mdx()` adds. */
	remarkPlugins?: Options["remarkPlugins"];
	/** rehype plugins, such as a code highlighter that runs on the server. */
	rehypePlugins?: Options["rehypePlugins"];
};

/** The module that MDX asks for its components: it returns the app's map. */
const PROVIDER = "virtual:ebi/mdx-components";
/** `@mdx-js/react` in the rsc environment. */
const REACT_STUB = "\0ebi:mdx-react";

/**
 * Compiles each `.mdx` file with MDX. A `.mdx` route or import is a server component. Its YAML
 * frontmatter is the module's `frontmatter` export, so the module's `meta` can read it:
 *
 * ```mdx
 * ---
 * title: Release notes
 * ---
 *
 * export function meta() {
 *   return [{ title: frontmatter.title }];
 * }
 * ```
 */
export function mdx(options: MdxOptions = {}): Plugin[] {
	const { components } = options;
	let root = process.cwd();
	const compiler = mdxRollup({
		include: /\.mdx$/u,
		jsxImportSource: "react",
		// Why a module of ours and not `@mdx-js/react`: that one reads a React context, which a server
		// component has none of. Ours returns the map, which works in each environment.
		...(components == null ? {} : { providerImportSource: PROVIDER }),
		remarkPlugins: [remarkFrontmatter, remarkMdxFrontmatter, ...(options.remarkPlugins ?? [])],
		rehypePlugins: options.rehypePlugins ?? [],
	});
	const mapImport = (): string[] =>
		components == null
			? ["const components = {};"]
			: [`import components from ${JSON.stringify(path.resolve(root, components))};`];
	return [
		// Why `pre`: MDX must turn the file into JavaScript before the JSX and RSC transforms read it.
		{
			name: "ebi:mdx",
			enforce: "pre",
			// Why: MDX picks its development build, with source positions, from Vite's mode.
			config(config, env) {
				compiler.config(config, env);
			},
			async transform(code, id) {
				const compiled = await compiler.transform(code, id);
				if (compiled == null) {
					return null;
				}
				// Why JSON: MDX's map type is Rollup's, and a JSON string is a map for each bundler.
				const { map } = compiled;
				return { code: compiled.code, map: typeof map === "string" ? map : JSON.stringify(map) };
			},
		},
		{
			name: "ebi:mdx-components",
			// Why `pre`: Vite's own resolver runs before a plugin with no `enforce`, and it would resolve
			// `@mdx-js/react` to the package first.
			enforce: "pre",
			configResolved(config) {
				root = config.root;
			},
			resolveId(id) {
				if (id === PROVIDER) {
					return `\0${PROVIDER}`;
				}
				// Why: an app or a library can import `MDXProvider` from `@mdx-js/react`, which creates a
				// context. In the rsc environment that throws, so the stub renders the children, and its
				// `useMDXComponents` returns the map.
				return id === "@mdx-js/react" && this.environment.name === "rsc" ? REACT_STUB : null;
			},
			load(id) {
				if (id === `\0${PROVIDER}`) {
					return [...mapImport(), "export function useMDXComponents() { return components; }"].join(
						"\n",
					);
				}
				if (id !== REACT_STUB) {
					return null;
				}
				return [
					...mapImport(),
					"export function useMDXComponents(own) {",
					'\treturn typeof own === "function" ? own(components) : { ...components, ...own };',
					"}",
					"export function MDXProvider({ children }) { return children; }",
				].join("\n");
			},
		},
	];
}
