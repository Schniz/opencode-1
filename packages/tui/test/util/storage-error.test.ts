import { describe, expect, test } from "bun:test"
import { Cause } from "effect"
import { STORAGE_FULL_HINT, errorMessage } from "../../src/util/error"
import { storageErrorMessage } from "../../src/util/storage-error"
import { formatUnknownError } from "../../src/mini/stream-v2.transport"

const full = (code = "ENOSPC") =>
  Object.assign(new Error(`${code}: no space left on device, mkdir '/state/opencode/locks/abc.lock'`), { code })

describe("storage errors", () => {
  test("maps an Effect.tryPromise rejection on a full disk to an actionable message", () => {
    const error = new Cause.UnknownError(full(), "An error occurred in Effect.tryPromise")
    expect(storageErrorMessage(error)).toBe(STORAGE_FULL_HINT)
  })

  test("walks causes for a full disk and ignores other failures", () => {
    expect(storageErrorMessage(new Error("outer", { cause: full("EDQUOT") }))).toBe(STORAGE_FULL_HINT)
    expect(storageErrorMessage(Object.assign(new Error("missing"), { code: "ENOENT" }))).toBeUndefined()
  })

  test("maps server UnknownError bodies with the storage message", () => {
    const error = Object.assign(new Error("Storage is full"), { _tag: "UnknownError" })
    expect(storageErrorMessage(error)).toBe(STORAGE_FULL_HINT)
    expect(errorMessage(error)).toBe(STORAGE_FULL_HINT)
    expect(errorMessage({ _tag: "UnknownError", message: "Storage is full" })).toBe(STORAGE_FULL_HINT)
    expect(formatUnknownError({ _tag: "UnknownError", message: "Storage is full" })).toBe(STORAGE_FULL_HINT)
  })
})
