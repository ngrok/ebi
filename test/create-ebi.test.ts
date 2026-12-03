// Keeps the `create-ebi` templates on the versions that this repo tests. `package-policy.test.ts`
// checks Node 26 and ESM for them.
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import ebi from "../package.json" with { type: "json" };

const root = path.resolve(import.meta.dirname, "..");
const tested: Record<string, string> = { ...ebi.devDependencies };

function read(file: string): {
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
} {
	return JSON.parse(readFileSync(path.join(root, file), "utf8")) as ReturnType<typeof read>;
}

describe.each(["site", "app"])("the %s template", (template) => {
	const pkg = read(`packages/create-ebi/templates/${template}/package.json`);

	it("pins each dependency to the version that ebi's tests use", () => {
		const drift = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })
			.filter(([name]) => name !== "@ngrok/ebi")
			.filter(([name, version]) => tested[name] !== version)
			.map(([name, version]) => `${name}: ${version}, tested ${String(tested[name])}`);

		expect(drift).toStrictEqual([]);
	});
});

it("create-ebi releases with @ngrok/ebi", () => {
	const changesets = JSON.parse(
		readFileSync(path.join(root, ".changeset/config.json"), "utf8"),
	) as {
		fixed: string[][];
	};

	expect(changesets.fixed).toContainEqual(["@ngrok/ebi", "create-ebi"]);
});
