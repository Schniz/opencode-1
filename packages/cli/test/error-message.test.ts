import { expect, test } from "bun:test"
import { errorMessage } from "../src/util/error"

test("reports a full disk as the storage hint and keeps other messages", () => {
  const full = Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })
  expect(errorMessage(full)).toBe("Storage is full. Free up disk space and try again.")
  expect(errorMessage(new Error("plain failure"))).toBe("plain failure")
})
