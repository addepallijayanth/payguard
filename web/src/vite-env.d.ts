/// <reference types="vite/client" />

// CSS-only font package (no type declarations). Declared so TypeScript's side-effect import check
// (noUncheckedSideEffectImports, on by default since TypeScript 6) accepts `import '@fontsource-variable/inter'`.
declare module '@fontsource-variable/inter';
