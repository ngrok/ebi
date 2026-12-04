---
"@ngrok/ebi": minor
---

Stop the build with `EBI_COMPILER_IN_RSC` when the React Compiler compiles a module for the `rsc` environment. In dev, the module's transform fails with the same error, and the dev overlay shows it. A compiled server component fails only when it renders, because React 19's compiler runtime reads client internals that the server components build does not have. The check reads each module's code after the other plugins, so an alias does not hide the import, and it knows both runtimes (`react/compiler-runtime`, and `react-compiler-runtime` for compiler targets 17 and 18). A module whose own file imports the runtime, such as a linked package that ships compiled, does not trigger it. The fix is to skip the `rsc` environment in the compiler plugin.
