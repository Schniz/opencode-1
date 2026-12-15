import path from "node:path"
import { expect } from "bun:test"
import { OpenCode } from "@opencode/client"
import { Database } from "@opencode/core/database/database"
import { Generate } from "@opencode/core/generate"
import { Global } from "@opencode/util/global"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import type { LayerNode } from "@opencode/util/effect/layer-node"
import { Context, Effect, Layer, Logger, PlatformError, References } from "effect"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

const large = "x".repeat(60_000)

const boot = (overrides: LayerNode.Replacements = []) =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped("opencode-defect-response-")
    const server = yield* serveRoutes(
      {
        app: { version: "test" },
        database: { path: path.join(dir.path, "opencode.db") },
        models: { fetch: false },
        fs: { filewatcher: false },
      },
      [Global.node.replace(tempGlobalLayer), ...overrides],
    )
    const db = Context.get(server.context, Database.Service).db
    return {
      db,
      handler: server.handler,
      location: { directory: dir.path },
      request: (method: string, route: string, body?: unknown) =>
        Effect.promise(async () => {
          const response = await server.fetch(`http://opencode.local${route}`, {
            method,
            headers: { "content-type": "application/json" },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          })
          return { status: response.status, body: await response.text() }
        }),
      api: OpenCode.make({
        baseUrl: "http://opencode.local",
        fetch: Object.assign(
          (input: string | URL | Request, init?: RequestInit) => server.handler(new Request(input, init)),
          { preconnect: fetch.preconnect },
        ),
      }),
    }
  })

it.live("a write on a full disk answers 500 with the storage reason instead of an empty body", () =>
  Effect.gen(function* () {
    const server = yield* boot()
    const session = yield* Effect.promise(() => server.api.session.create({ location: server.location }))
    // A real SQLITE_FULL: SQLite never lowers the limit below the current size, so 1 means the database may not grow
    // and a write that needs a new page fails.
    yield* server.db.run("PRAGMA max_page_count = 1").pipe(Effect.orDie)

    const prompt = yield* server.request("POST", `/api/session/${session.id}/prompt`, { text: large })
    expect(prompt.status).toBe(500)
    expect(JSON.parse(prompt.body)).toEqual({
      _tag: "UnknownError",
      message: "Storage is full",
      ref: expect.stringMatching(/^err_[0-9a-f]{8}$/),
    })
  }),
)

it.live("other defects answer 500 with a ref, and unknown routes keep their 404", () =>
  Effect.gen(function* () {
    const server = yield* boot()
    const session = yield* Effect.promise(() => server.api.session.create({ location: server.location }))
    // A query that is simply wrong is a bug, not a storage failure: an empty table shadows the sessions.
    yield* server.db.run("CREATE TEMP TABLE session_v2 (shadow text)").pipe(Effect.orDie)
    const read = yield* server.request("GET", `/api/session/${session.id}`)
    yield* server.db.run("DROP TABLE temp.session_v2").pipe(Effect.orDie)
    expect(read.status).toBe(500)
    expect(JSON.parse(read.body)).toEqual({
      _tag: "UnknownError",
      message: "Server failed to handle the request. Check server logs for details.",
      ref: expect.stringMatching(/^err_[0-9a-f]{8}$/),
    })

    expect((yield* server.request("GET", "/api/does-not-exist")).status).toBe(404)
  }),
)

it.live("the defect log redacts credentials in the request's query", () =>
  Effect.gen(function* () {
    const server = yield* boot()
    const session = yield* Effect.promise(() => server.api.session.create({ location: server.location }))
    const routes: unknown[] = []
    const logger = Logger.make((options) => {
      routes.push(options.fiber.getRef(References.CurrentLogAnnotations).route)
    })
    yield* server.db.run("CREATE TEMP TABLE session_v2 (shadow text)").pipe(Effect.orDie)
    const response = yield* Effect.promise(() =>
      server.handler(
        new Request(`http://opencode.local/api/session/${session.id}?ticket=1.secret&auth_token=b3BlbmNvZGU6c2VjcmV0`),
        Context.make(Logger.CurrentLoggers, new Set([logger])),
      ),
    )
    yield* server.db.run("DROP TABLE temp.session_v2").pipe(Effect.orDie)
    expect(response.status).toBe(500)
    expect(routes).toContain(`GET /api/session/${session.id}?ticket=REDACTED&auth_token=REDACTED`)
  }),
)

it.live("a filesystem defect on a full disk answers 500 with the storage reason instead of an empty body", () =>
  Effect.gen(function* () {
    // The flock shape: a PlatformError defect holding the ENOSPC filesystem error as its reason's cause.
    const full = PlatformError.systemError({
      _tag: "Unknown",
      module: "FileSystem",
      method: "makeDirectory",
      pathOrDescriptor: "/state/opencode/locks/abc.lock",
      cause: Object.assign(new Error("ENOSPC: no space left on device, mkdir '/state/opencode/locks/abc.lock'"), {
        code: "ENOSPC",
      }),
    })
    const generate = makeLocationNode({
      service: Generate.Service,
      layer: Layer.succeed(
        Generate.Service,
        Generate.Service.of({
          text: () => Effect.die(full),
          image: () => Effect.die("unused"),
          decisions: () => Effect.die("unused"),
          transcription: () => Effect.die("unused"),
          speech: () => Effect.die("unused"),
          video: {
            start: () => Effect.die("unused"),
            status: () => Effect.die("unused"),
            result: () => Effect.die("unused"),
            cancel: () => Effect.die("unused"),
          },
        }),
      ),
      deps: [],
    })
    const server = yield* boot([Generate.node.replace(generate)])

    const prompt = yield* server.request("POST", "/api/experimental/generate", { prompt: "hello" })
    expect(prompt.status).toBe(500)
    expect(JSON.parse(prompt.body)).toEqual({
      _tag: "UnknownError",
      message: "Storage is full",
      ref: expect.stringMatching(/^err_[0-9a-f]{8}$/),
    })
  }),
)

it.live("writing to a full device answers 500 with the storage reason instead of an empty body", () =>
  Effect.gen(function* () {
    if (process.platform === "win32") return
    if (!(yield* Effect.promise(() => Bun.file("/dev/full").exists()))) return
    const server = yield* boot()
    const url = new URL("/api/experimental/fs/write", "http://opencode.local")
    url.searchParams.set("location[directory]", server.location.directory)
    url.searchParams.set("path", "/dev/full")

    const response = yield* Effect.promise(() => server.handler(new Request(url, { method: "POST", body: "hello" })))
    expect(response.status).toBe(500)
    expect(yield* Effect.promise(() => response.json())).toEqual({
      _tag: "UnknownError",
      message: "Storage is full",
      ref: expect.stringMatching(/^err_[0-9a-f]{8}$/),
    })
  }),
)
