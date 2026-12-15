export * as StorageFailure from "./storage-failure.js"

import { resultCode } from "#sqlite"
import { Cause } from "effect"
import { isSqlError, type SqlError } from "effect/sql/SqlError"

// SQLite primary result codes that mean storage itself can't be used, as opposed to a bad statement or a constraint,
// each with a message that doesn't name the database engine, since callers only know about "storage". BUSY and LOCKED
// only surface once a write has already waited out `busy_timeout`, so the write is lost just like on a full disk.
const messages = new Map([
  [5, "Storage is in use by another process"], // SQLITE_BUSY
  [6, "Storage is in use by another process"], // SQLITE_LOCKED
  [8, "Storage is read-only"], // SQLITE_READONLY
  [10, "Storage couldn't be read or written"], // SQLITE_IOERR
  [11, "Storage is damaged"], // SQLITE_CORRUPT
  [13, "Storage is full"], // SQLITE_FULL
  [14, "Storage couldn't be opened"], // SQLITE_CANTOPEN
  [26, "Storage is damaged"], // SQLITE_NOTADB
])

/** The readable message for the storage failure that failed an effect, if that is what failed it. */
export function message(cause: Cause.Cause<unknown>) {
  return cause.reasons
    .flatMap((reason) =>
      Cause.isInterruptReason(reason) ? [] : [Cause.isFailReason(reason) ? reason.error : reason.defect],
    )
    .map(messageFromError)
    .find((found) => found !== undefined)
}

// ENOSPC is a full disk; EDQUOT is the same failure reported against a quota.
const fullCodes = new Set(["ENOSPC", "EDQUOT"])

/**
 * The readable message for the storage failure an error holds, if that is what it holds: a SqlError's SQLite
 * result, a filesystem error's `code`, or either under the wrappers errors accumulate (an `Effect.tryPromise`
 * UnknownError, a PlatformError's reason, a drizzle query error's Cause, an AggregateError's errors). The walk
 * stops at a node it has already seen and after a bounded number of nodes, so a cyclic chain terminates.
 */
export function messageFromError(error: unknown) {
  return fromError(error, new Set())
}

function fromError(error: unknown, seen: Set<unknown>): string | undefined {
  if (typeof error !== "object" || error === null || seen.has(error) || seen.size >= 64) return undefined
  seen.add(error)
  return (
    (isSqlError(error) ? fromSqlError(error) : undefined) ??
    ("code" in error && typeof error.code === "string" && fullCodes.has(error.code) ? "Storage is full" : undefined) ??
    children(error)
      .map((child) => fromError(child, seen))
      .find((found) => found !== undefined)
  )
}

// The next errors to inspect: a Cause's failures and defects, else the cause chain a wrapper carries.
function children(error: object) {
  if (Cause.isCause(error))
    return error.reasons.flatMap((reason) =>
      Cause.isInterruptReason(reason) ? [] : [Cause.isFailReason(reason) ? reason.error : reason.defect],
    )
  return [
    ...("reason" in error ? [error.reason] : []),
    ...("cause" in error ? [error.cause] : []),
    ...(error instanceof AggregateError ? error.errors : []),
  ]
}

/** The readable message for a SqlError the driver reported as a storage failure. */
export function fromSqlError(error: SqlError) {
  const code = resultCode(error.reason.cause)
  // An extended result code (SQLITE_IOERR_WRITE) keeps its primary code in the low byte.
  return code === undefined ? undefined : messages.get(code & 0xff)
}
