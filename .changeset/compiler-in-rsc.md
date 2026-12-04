---
"@ngrok/ebi": minor
---

Stop the build and the dev server with `EBI_COMPILER_IN_RSC` when the React Compiler compiles a module for the `rsc` environment. The compiler's memo cache reads React's client internals, which the server components build does not have, so a compiled server component fails only when it renders. The check reads each module's code after every plugin, so an alias or an external does not hide it, and it knows both runtimes (`react/compiler-runtime`, and `react-compiler-runtime` for compiler targets 17 and 18). A module that imports the runtime in its own source, such as a linked package that ships compiled, does not trigger it. The fix is to skip the `rsc` environment in the compiler plugin.
