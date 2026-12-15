import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { Snapshot } from "@opencode/core/snapshot"
import { SessionNotFoundError, UnknownError } from "@opencode/protocol/errors"
import { expect, test } from "bun:test"
import { Effect, Logger, References } from "effect"
import { failedMessageDecode, failedSnapshot, missingSession } from "../src/handlers/session-error"

test("yieldable session errors preserve the handler failure policy", async () => {
  const sessionID = Session.ID.create()
  const error = await Effect.runPromise(
    Effect.fail(new Session.NotFoundError({ sessionID })).pipe(
      Effect.catchTag("Session.NotFoundError", missingSession),
      Effect.flip,
    ),
  )

  expect(error).toBeInstanceOf(SessionNotFoundError)
  expect(error).toMatchObject({ sessionID, message: `Session not found: ${sessionID}` })
})

test("message decode policy preserves its reference and log annotations", async () => {
  const sessionID = Session.ID.create()
  const messageID = SessionMessage.ID.create()
  const messages: unknown[] = []
  const annotations: Array<Record<string, unknown>> = []
  const logger = Logger.make<unknown, void>((options) => {
    messages.push(options.message)
    annotations.push({ ...options.fiber.getRef(References.CurrentLogAnnotations) })
  })
  const error = await Effect.runPromise(
    Effect.fail(new Session.MessageDecodeError({ sessionID, messageID })).pipe(
      Effect.catchTag("Session.MessageDecodeError", failedMessageDecode),
      Effect.flip,
      Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
    ),
  )

  expect(error).toBeInstanceOf(UnknownError)
  expect(error.message).toBe("Unexpected server error. Check server logs for details.")
  expect(error.ref).toMatch(/^err_[0-9a-f]{8}$/)
  expect(messages).toEqual([["failed to decode session message"]])
  expect(annotations).toEqual([{ ref: error.ref, sessionID, messageID }])
})

const snapshotFailure = async (error: Snapshot.Error) => {
  const sessionID = Session.ID.create()
  const messages: unknown[] = []
  const logger = Logger.make<unknown, void>((options) => {
    messages.push(options.message)
  })
  const failure = await Effect.runPromise(
    Effect.fail(error).pipe(
      Effect.catchTag("Snapshot.Error", failedSnapshot("diff session turn", sessionID)),
      Effect.flip,
      Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
    ),
  )
  return { failure, messages }
}

test("snapshot storage failures surface the storage reason, other failures stay generic", async () => {
  const full = Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })
  const storage = await snapshotFailure(new Snapshot.Error({ operation: "diff", message: full.message, cause: full }))
  expect(storage.failure).toBeInstanceOf(UnknownError)
  expect(storage.failure.message).toBe("Storage is full")
  expect(storage.failure.ref).toMatch(/^err_[0-9a-f]{8}$/)
  expect(storage.messages.map((message) => (message as unknown[])[0])).toEqual(["failed to diff session turn"])

  const other = await snapshotFailure(
    new Snapshot.Error({ operation: "diff", message: "boom", cause: new Error("boom") }),
  )
  expect(other.failure.message).toBe("Unexpected server error. Check server logs for details.")
})
