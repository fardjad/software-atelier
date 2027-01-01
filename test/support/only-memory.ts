/**
 * Runs before all tests: they use no real disk, they reach no other program, neither by starting it
 * nor over a network, and each one starts at the same time.
 */
import { afterEach } from "bun:test";
import { setTime, stopClock } from "./clock.ts";
import { replaceNetwork } from "./memory-network.ts";
import { refuseDisk } from "./no-disk.ts";
import { refusePrograms } from "./no-programs.ts";

stopClock();
afterEach(() => setTime());
replaceNetwork();
refusePrograms();
// Two tests write a page of the docs again if somebody asks for it.
if (!process.env.WRITE_GLOSSARY && !process.env.WRITE_NEEDS) refuseDisk();
