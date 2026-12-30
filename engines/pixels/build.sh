#!/usr/bin/env bash
# Builds public/engines/ssim2.wasm and quant.wasm. Needs Rust 1.89+ with the wasm32-unknown-unknown target.
set -euo pipefail
cd "$(dirname "$0")"; out=../../public/engines; mkdir -p "$out"
export RUSTFLAGS="-C target-feature=+simd128"
for pair in score:ssim2 quant:quant; do
  cargo build --release --locked --target wasm32-unknown-unknown --no-default-features --features "${pair%%:*}" \
    --target-dir "target/${pair%%:*}"
  cp "target/${pair%%:*}/wasm32-unknown-unknown/release/pixels.wasm" "$out/${pair##*:}.wasm"
done
