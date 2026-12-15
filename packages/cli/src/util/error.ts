import { storageErrorMessage } from "@opencode/tui/util/storage-error"

export function errorMessage(error: unknown) {
  const storage = storageErrorMessage(error)
  if (storage !== undefined) return storage
  if (error instanceof Error) return error.message
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") {
    return error.message
  }
  return String(error)
}
