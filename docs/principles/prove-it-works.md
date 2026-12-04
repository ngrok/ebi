# Prove it works

Before you report a change as done, run the checks that would catch it if it were wrong, and say what you ran. A claim with no check is a guess.

**Why:** A reviewer cannot rerun your session. The check output is the only evidence that the change does what you say.

**Applies to:** code, prose.

**Signs you missed it:**

- "Should work" or "this fixes it" with no command output.
- A change to the router, the segment owners, or prefetch that nobody ran in a real browser.
- A change to a page that nobody saw in site mode and in app mode, or with JavaScript off.
- A claim about a request count with no network log of the navigation.
- A change to a stream or a prerendered shell that nobody saw on the built app.
- A README example that nobody ran.
- A defect that you fix before you see it fail. Run the report first: a dependency or an earlier change can have fixed it.
- An example of output, such as an error message or CLI JSON, that no run of the real command gave.
- A test that passes on your machine because of a file outside the repo, such as a `package.json` in the temp directory. Give the test each file that it needs.

**In this repo:**

- [AGENTS.md § Before you finish](../../AGENTS.md#before-you-finish).
- For a change that a visitor sees, build the package, build and serve the fixture in `test/fixtures/site` or `test/fixtures/app`, and open the page in a browser. Count the requests of each navigation in the network log. Stop the server after.
- For a change to the CLI, run it on a fixture and show its output.

**Enforced by:** the Vibe Check CI workflow. It runs format, lint, typecheck, tests, and the build.
