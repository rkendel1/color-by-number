# VTracer (vendored WebAssembly build)

Region forming for the conversion engine (`src/conversion/watershed.ts`) uses VTracer's watershed clustering.

- Upstream: https://github.com/visioncortex/vtracer, commit `56a0d6a5220dd122c1acc62c7b10b0c93f538707`, crate `nodejs/` (`vtracer-wasm` 1.0.0)
- License: MIT OR Apache-2.0 (`LICENSE` here is the upstream MIT text)
- Built with: `wasm-pack build --target web --release` (wasm-pack 0.15.0, wasm-bindgen 0.2.130) from the `nodejs/` directory
- `vtracer_wasm_bg.wasm` sha256: `df0df95c2f584a20e8ae9b63d8d5b98fee9b38759cb7e6fbf72aeebc32f334b1`

The files are generated output: do not edit them. To update, rebuild from a newer upstream commit, replace the three
`vtracer_wasm*` files, update this file, and re-pin the conversion tests (output checksums will change if VTracer's
algorithm changed). The published `@visioncortex/vtracer` npm package is a Node-only build (no browser target), which
is why this is built from source.
