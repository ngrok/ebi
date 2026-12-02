# Explain the number

When you state a number (latency, a request count, a size, TTFB, LCP, INP, memory), say how you got it and what it measures. Never state a number that you did not measure.

**Why:** A number reads as a fact. One with no method cannot be checked, and one that measures the wrong thing misleads the reader who acts on it.

**Applies to:** code, prose.

**Signs you missed it:**

- "Faster" in a changeset or a PR with no before and after.
- A navigation latency with no browser, network throttle, cache state, or point where the clock starts and stops.
- A JavaScript size with no note of gzip or no gzip, or of first load or the whole build.
- A Core Web Vitals figure from a dev server, or with no device and network profile.
- One run, when the spread between runs is larger than the change.
- A run of the base and then a run of the branch. A machine drifts between two runs, so run the two in turn and compare each pair.
- A change that ships with a gain inside the spread. If you cannot measure the gain, do not ship the change.
- A "before" that is not the last release, with no word on what it is. Name the base of each comparison.

**In this repo:** changesets and PR descriptions. For a performance change, measure `main` and the branch with the same command on the same machine, and give the command. Compare with React Router on the same fixture when the claim is about it. The prototype numbers in the [north star](../north-star.md#fast) are the bar.

**Enforced by:** review.
