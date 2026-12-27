#!/bin/sh
# 重新编译 PDF 引擎。只有改动 engine/ 时才需要；编好的产物已放在 vendor/engine/。
# 需要：Rust 1.92 以上；rustup target add wasm32-unknown-unknown；cargo install wasm-bindgen-cli --version <与 engine/Cargo.lock 一致>
set -e
cd "$(dirname "$0")/.."
TARGET="${CARGO_TARGET_DIR:-$PWD/engine/target}"
OUT="$TARGET/quokkadown-bindgen"
mkdir -p "$OUT" vendor/engine
# 不把本机路径（含用户名）写进产物。
export RUSTFLAGS="$RUSTFLAGS --remap-path-prefix=$(cd engine && rustc --print sysroot)=/rust --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=$PWD=/src"
(cd engine && CARGO_TARGET_DIR="$TARGET" cargo build --release --target wasm32-unknown-unknown)
"${WASM_BINDGEN:-wasm-bindgen}" --target web --out-name engine --out-dir "$OUT" "$TARGET/wasm32-unknown-unknown/release/quokkadown_engine.wasm"
# 逐项写明特性：--all-features 会产出浏览器不认识的模块。
./node_modules/.bin/wasm-opt --mvp-features --enable-bulk-memory --enable-bulk-memory-opt --enable-sign-ext \
  --enable-nontrapping-float-to-int --enable-mutable-globals --enable-reference-types --enable-multivalue \
  --enable-call-indirect-overlong -Os --strip-debug --strip-producers "$OUT/engine_bg.wasm" -o "$OUT/opt.wasm"
node -e 'new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))' "$OUT/opt.wasm"
if grep -aqF "$HOME" "$OUT/opt.wasm"; then echo "产物里有本机路径，没有更新 vendor/engine/"; exit 1; fi
cp "$OUT/opt.wasm" vendor/engine/engine_bg.wasm
cp "$OUT/engine.js" "$OUT/engine.d.ts" "$OUT/engine_bg.wasm.d.ts" vendor/engine/
echo "完成：vendor/engine/"
