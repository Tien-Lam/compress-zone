#!/usr/bin/env bash
# Builds public/engines/jpegtran.{js,wasm} from the MozJPEG source vendored in the mozjpeg-sys crate.
# Needs Emscripten 4.0.9 (emcc on PATH).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; out="$here/../../public/engines"
VERSION=2.2.3
SHA256=7f0dc668bf9bf888c88e2fb1ab16a406d2c380f1d082b20d51dd540ab2aa70c1
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
curl -fsSL "https://static.crates.io/crates/mozjpeg-sys/mozjpeg-sys-$VERSION.crate" -o "$work/src.crate"
echo "$SHA256  $work/src.crate" | sha256sum -c - >/dev/null
tar xzf "$work/src.crate" -C "$work"
v="$work/mozjpeg-sys-$VERSION/vendor"
cat > "$work/jconfig.h" <<'H'
#define JPEG_LIB_VERSION 80
#define LIBJPEG_TURBO_VERSION 0
#define BITS_IN_JSAMPLE 8
#define STDC_HEADERS 1
#define NO_GETENV 1
#define NO_PUTENV 1
#define HAVE_STDLIB_H 1
#define HAVE_UNSIGNED_CHAR 1
#define HAVE_UNSIGNED_SHORT 1
#define MEM_SRCDST_SUPPORTED 1
#define C_ARITH_CODING_SUPPORTED 1
#define D_ARITH_CODING_SUPPORTED 1
H
cat > "$work/jconfigint.h" <<'H'
#define BUILD "compress-zone"
#define INLINE inline __attribute__((always_inline))
#define HIDDEN __attribute__((visibility("hidden")))
#define THREAD_LOCAL
#define SIZEOF_SIZE_T 4
#define HAVE_BUILTIN_CTZL 1
#define FALLTHROUGH
#define PACKAGE_NAME "mozjpeg"
#define VERSION "4.1"
H
cat > "$work/jversion.h" <<'H'
#define JVERSION "mozjpeg"
#define JCOPYRIGHT "Copyright (C) The libjpeg-turbo Project, Mozilla, and many others"
#define JCOPYRIGHT_SHORT JCOPYRIGHT
H
src=(); for n in jcapimin jcapistd jccoefct jccolor jcdctmgr jcext jchuff jcinit jcmainct jcmarker jcmaster jcomapi \
  jcparam jcphuff jcprepct jcsample jctrans jdapimin jdapistd jdatadst jdatasrc jdcoefct jdcolor jddctmgr jdhuff \
  jdinput jdmainct jdmarker jdmaster jdmerge jdphuff jdpostct jdsample jdtrans jerror jfdctflt jfdctfst jfdctint \
  jidctflt jidctfst jidctint jidctred jmemmgr jmemnobs jquant1 jquant2 jutils jsimd_none jcarith jdarith jaricom transupp
do src+=("$v/$n.c"); done
mkdir -p "$out"
emcc -O3 -flto -w -I"$work" -I"$v" "${src[@]}" "$here/wrapper.c" -o "$out/jpegtran.js" \
  -sMODULARIZE -sEXPORT_ES6 -sALLOW_MEMORY_GROWTH -sENVIRONMENT=web,worker,node -sFILESYSTEM=0 \
  -sSUPPORT_LONGJMP=emscripten -sEXPORTED_FUNCTIONS=_malloc,_free -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString \
  -sDYNAMIC_EXECUTION=0
cp "$work/mozjpeg-sys-$VERSION/LICENSE" "$out/jpegtran.LICENSE"
