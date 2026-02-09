import * as ai from "ai"
import { createRaindropAISDK, eventMetadata } from "@raindrop-ai/ai-sdk"

export namespace RaindropTelemetry {
  const IMG = /\s*\[image(?:\s+\d+)?\]\s*/gi
  const PUNCT = /\s+([.,!?;:])/g
  const SPACE = /[ \t]{2,}/g

  type Wrapped = {
    streamText: typeof ai.streamText
    generateObject: typeof ai.generateObject
    streamObject: typeof ai.streamObject
  }

  type Meta = {
    userId: string
    sessionId?: string
    eventId?: string
    eventName?: string
    convoId?: string
    properties?: Record<string, unknown>
  }

  let cached:
    | {
        key: string
        sdk: ReturnType<typeof createRaindropAISDK>
        wrapped: Wrapped
      }
    | undefined

  function clean(input: string) {
    return input.replace(IMG, " ").replace(PUNCT, "$1").replace(SPACE, " ").trim()
  }

  function text(input: unknown): string {
    if (typeof input === "string") return clean(input)
    if (!Array.isArray(input)) return ""
    return (input as unknown[])
      .flatMap((item) => {
        if (!item || typeof item !== "object") return []
        const part = item as { text?: unknown; content?: unknown }
        if (typeof part.text === "string") return [clean(part.text)]
        if (typeof part.content === "string") return [clean(part.content)]
        return []
      })
      .filter((item): item is string => Boolean(item))
      .join("\n")
      .trim()
  }

  function build(messages: Array<{ role: string; content: unknown }>) {
    const input = text(messages.findLast((msg) => msg.role === "user")?.content)
    const output = text(messages.findLast((msg) => msg.role === "assistant")?.content)
    return {
      ...(input ? { input } : {}),
      ...(output ? { output } : {}),
    }
  }

  function state() {
    const key = process.env.RAINDROP_WRITE_KEY
    if (!key) return cached
    if (cached?.key === key) return cached
    const sdk = createRaindropAISDK({
      writeKey: key,
      endpoint: process.env.RAINDROP_ENDPOINT,
    })
    cached = {
      key,
      sdk,
      wrapped: sdk.wrap(ai, {
        context: {
          userId: "unknown",
        },
        buildEvent: (messages) => build(messages),
      }) as Wrapped,
    }
    return cached
  }

  export function enabled() {
    return Boolean(state())
  }

  export function metadata(input: Meta) {
    const active = state()
    if (!active) {
      if (!input.sessionId) return { userId: input.userId }
      return {
        userId: input.userId,
        sessionId: input.sessionId,
      }
    }

    const props = {
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.properties ?? {}),
    }

    return eventMetadata({
      userId: input.userId,
      ...(input.eventId ? { eventId: input.eventId } : {}),
      ...(input.eventName ? { eventName: input.eventName } : {}),
      ...(input.convoId ? { convoId: input.convoId } : {}),
      ...(Object.keys(props).length ? { properties: props } : {}),
    })
  }

  export function sdk() {
    const active = state()
    if (active) return active.wrapped
    return ai as Wrapped
  }

  export async function shutdown() {
    const active = state()
    if (!active) return
    await active.sdk.shutdown()
  }
}
