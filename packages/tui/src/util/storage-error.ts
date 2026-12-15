import { StorageFailure } from "@opencode/core/database/storage-failure"
import { formatStorageMessage } from "./error"
import { isRecord } from "./record"

// A server `UnknownError` body already carries the readable storage message instead of an errno code.
const storageMessage = "Storage is full"

/** The short actionable message for a storage failure in an error's cause chain, if it holds one. */
export function storageErrorMessage(error: unknown): string | undefined {
  const failure = StorageFailure.messageFromError(error)
  if (failure !== undefined) return formatStorageMessage(failure)
  if (hasStorageMessage(error)) return formatStorageMessage(storageMessage)
  return undefined
}

function hasStorageMessage(error: unknown) {
  const seen = new Set<unknown>()
  const stack: unknown[] = [error]
  let visited = 0
  while (stack.length > 0 && visited < 64) {
    const current = stack.pop()
    if (typeof current !== "object" || current === null || seen.has(current)) continue
    seen.add(current)
    visited += 1
    if (!isRecord(current)) continue
    if (current.message === storageMessage) return true
    if ("reason" in current) stack.push(current.reason)
    if ("cause" in current) stack.push(current.cause)
  }
  return false
}
