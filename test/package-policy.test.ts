// Guards the repo-wide rule: Node 26 LTS and ESM only. A change that adds a CommonJS build, a
// `require` export condition, a `.cjs` file, or another Node version fails here.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const root = new URL("..", import.meta.url);

function read(file: string): string {
	return readFileSync(new URL(file, root), "utf8");
}

const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
	.split("\n")
	.filter(Boolean);

/** Each string leaf of `exports`, with the condition path that leads to it. */
function exportTargets(value: unknown, conditions: string[] = []): [string[], string][] {
	if (typeof value === "string") {
		return [[conditions, value]];
	}
	if (typeof value !== "object" || value == null) {
		return [];
	}
	return Object.entries(value).flatMap(([key, child]) =>
		exportTargets(child, [...conditions, key]),
	);
}

describe("package policy: Node 26 LTS and ESM only", () => {
	// oxlint-disable-next-line typescript/no-unsafe-assignment -- package.json is JSON; the assertions below check each field.
	const pkg: Record<string, unknown> = JSON.parse(read("package.json"));

	it("pins Node 26 in package.json, .nvmrc, and every CI setup-node step", () => {
		expect(pkg.engines).toStrictEqual({ node: "^26.15.0" });
		expect(read(".nvmrc").trim()).toMatch(/^v?26\.\d+\.\d+$/u);

		const workflows = tracked.filter((file) => file.startsWith(".github/workflows/"));
		const pinned = workflows.flatMap((file) =>
			[...read(file).matchAll(/node-version(?:-file)?:\s*(?<value>\S+)/gu)].map(
				(match) => `${file}: ${match.groups?.value ?? ""}`,
			),
		);

		expect(pinned.length).toBeGreaterThan(0);
		expect(pinned.filter((line) => !line.endsWith(': ".nvmrc"'))).toStrictEqual([]);
	});

	it("is an ES module package with only `types` and `import` export conditions", () => {
		expect(pkg.type).toBe("module");
		expect(pkg.main).toBeUndefined();

		const targets = exportTargets(pkg.exports);
		const conditions = new Set(
			targets.flatMap(([path]) => path.filter((key) => !key.startsWith("."))),
		);

		expect([...conditions].toSorted()).toStrictEqual(["import", "types"]);
		expect(
			targets
				.filter(([, target]) => !/\.(?:d\.ts|js|json)$/u.test(target))
				.map(([, target]) => target),
		).toStrictEqual([]);
	});

	it("keeps every package.json, the create-ebi templates included, on Node 26 and ESM", () => {
		const manifests = tracked.filter((file) => file.endsWith("package.json"));
		const drift = manifests.filter((file) => {
			// oxlint-disable-next-line typescript/no-unsafe-assignment -- package.json is JSON; the check reads two fields.
			const manifest: Record<string, unknown> = JSON.parse(read(file));
			return (
				manifest.type !== "module" ||
				JSON.stringify(manifest.engines) !== JSON.stringify({ node: "^26.15.0" })
			);
		});

		expect(manifests.length).toBeGreaterThan(1);
		expect(drift).toStrictEqual([]);
	});

	it("builds ESM only", () => {
		expect(read("tsdown.config.ts")).toMatch(/format: "esm"/u);
	});

	it("has no CommonJS files or calls in source", () => {
		expect(tracked.filter((file) => /\.c[jt]sx?$/u.test(file))).toStrictEqual([]);

		const source = tracked.filter(
			(file) =>
				/^(?:src|scripts|test|packages)\/.*\.[jt]sx?$/u.test(file) &&
				!file.includes("/build/") &&
				file !== "test/package-policy.test.ts",
		);
		const commonJs = source.filter((file) =>
			/\brequire\(|\bmodule\.exports\b|\bcreateRequire\b|\b__dirname\b|\b__filename\b/u.test(
				read(file),
			),
		);

		expect(commonJs).toStrictEqual([]);
	});
});
