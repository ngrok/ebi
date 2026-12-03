# Stay close to Vite

When the framework's dev server does a job that `vite dev` also does, do it as Vite does: the same output, the same config options, and the same defaults. Differ only where the framework has its own job, and give the reason. The same holds for the build and `vite build`, and for `@vitejs/plugin-rsc`.

**Why:** An app developer already knows `vite dev`. When the dev server prints, reads config, and acts as Vite does, the developer learns nothing new, and a Vite plugin or a Vite doc applies as it is.

**Applies to:** code, prose.

**Signs you missed it:**

- A dev-server message in a format that `vite dev` does not use.
- A Vite option, such as `logLevel`, `base`, `server.host`, or `server.port`, that the framework ignores or reads in a different way.
- A framework option for a job that a Vite option or a `@vitejs/plugin-rsc` option already does.
- A Vite plugin from the ecosystem that works with `vite dev` and fails with the framework.
- A difference from `vite dev` that has no reason in a comment or in the README.

**In this repo:** `src/vite` is a Vite plugin, and it adds `@vitejs/plugin-rsc`. The app runs `app-server start`, which runs Vite in middleware mode inside `@ngrok/app-server`, and `vite build`. So Vite reads the config and owns HMR, and `app-server start` prints the URLs as `vite dev` does. The plugin adds only what the framework owns: the route manifest, the environments, and the build-time prerender.

**Enforced by:** review.
