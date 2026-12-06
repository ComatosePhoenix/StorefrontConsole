/**
 * Packaged-build entry point. It exists so a failure while loading the app
 * (database, configuration, SQLite, etc.) can still be shown to the user and
 * written to a log file instead of closing a double-clicked console instantly.
 */
import { fatal, logLine } from "./fatal.ts";

process.on("uncaughtException", (err) => {
  fatal("The app crashed with an unexpected error.", err);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  fatal("The app hit an unexpected promise rejection.", reason);
  process.exit(1);
});

import("./index.ts").catch((err: unknown) => {
  fatal("The app could not load its startup code.", err);
  process.exit(1);
});
