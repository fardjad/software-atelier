/** The functions of the system that Bun has no call for. Only Linux needs them. */
import { dlopen, FFIType } from "bun:ffi";

const { ptr, i32, u32 } = FFIType;
const FUNCTIONS = {
  setenv: { args: [ptr, ptr, i32], returns: i32 },
  unsetenv: { args: [ptr], returns: i32 },
  getpwuid: { args: [u32], returns: ptr },
} as const;

type Libc = ReturnType<typeof dlopen<typeof FUNCTIONS>>["symbols"];

export function withLibc<T>(use: (libc: Libc) => T): T {
  const { symbols, close } = openLibc();
  try {
    return use(symbols);
  } finally {
    close();
  }
}

function openLibc() {
  try {
    return dlopen("libc.so.6", FUNCTIONS);
  } catch {
    // Systems with musl, such as Alpine, have another name for it.
    return dlopen(
      `libc.musl-${process.arch === "arm64" ? "aarch64" : "x86_64"}.so.1`,
      FUNCTIONS,
    );
  }
}
