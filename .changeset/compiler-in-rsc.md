---
"@ngrok/ebi": minor
---

Stop the build with `EBI_COMPILER_IN_RSC` when the React Compiler compiles an app module for the `rsc` environment. A compiled server component calls the compiler's memo cache hook and fails only when it renders. The fix is `applyToEnvironment: (env) => env.name !== "rsc"` on the compiler plugin.
