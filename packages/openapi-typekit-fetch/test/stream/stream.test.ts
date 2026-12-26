import { describe, expect, expectTypeOf, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";
import { jsonLines, serverSentEvents, type ServerSentEvent } from "openapi-typekit-fetch/stream";
import type { paths } from "./schemas/stream.ts";

// Reading streamed responses item by item (openapi-typescript #2432): JSON Lines and server-sent events, typed from
// the document's OpenAPI 3.2 itemSchema.

/**
 * A body that arrives in exactly these chunks, each only when read, as from a network, recording whether its reader
 * cancelled it.
 */
function chunked(chunks: readonly string[]): { stream: ReadableStream<Uint8Array>; cancelled: () => boolean } {
  const encoder = new TextEncoder();
  let index = 0;
  let wasCancelled = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const chunk = chunks[index];
        index += 1;
        if (chunk === undefined) controller.close();
        else controller.enqueue(encoder.encode(chunk));
      },
      cancel() {
        wasCancelled = true;
      },
    },
    new CountQueuingStrategy({ highWaterMark: 0 }),
  );
  return { stream, cancelled: () => wasCancelled };
}

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}

describe("jsonLines", () => {
  test("parses each line, across any chunk boundaries and line endings", async () => {
    const { stream } = chunked([
      '{"delta":"Hel',
      'lo"}\r',
      '\n{"delta":',
      '" world"}\n\n',
      '{"delta":"!","done":true}',
    ]);
    expect(await collect(jsonLines(stream))).toEqual([
      { delta: "Hello" },
      { delta: " world" },
      { delta: "!", done: true },
    ]);
  });

  test("reads multi-byte characters split between chunks", async () => {
    const bytes = new TextEncoder().encode('{"delta":"café"}\n');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 14));
        controller.enqueue(bytes.slice(14));
        controller.close();
      },
    });
    expect(await collect(jsonLines(stream))).toEqual([{ delta: "café" }]);
  });

  test("throws on a line that isn't JSON", async () => {
    await expect(collect(jsonLines(chunked(['{"delta":"a"}\n', "not json\n"]).stream))).rejects.toThrow(SyntaxError);
  });

  test("cancels the body when the loop stops early, and only then", async () => {
    const early = chunked(['{"delta":"a"}\n{"delta":"b"}\n']);
    for await (const chunk of jsonLines(early.stream)) {
      expect(chunk).toEqual({ delta: "a" });
      break;
    }
    expect(early.cancelled()).toBe(true);
    expect(early.stream.locked).toBe(false);
    const whole = chunked(['{"delta":"a"}\n']);
    await collect(jsonLines(whole.stream));
    expect(whole.cancelled()).toBe(false);
    expect(whole.stream.locked).toBe(false);
  });
});

describe("serverSentEvents", () => {
  test("gives each event with the fields its block set", async () => {
    const { stream } = chunked([
      ": a comment\n",
      "event: update\nid: 7\nretry: 3000\ndata: first\ndata:  second\n\n",
      "data\n\n",
      "data:plain\r\n\r",
      "\n",
    ]);
    expect(await collect(serverSentEvents(stream))).toEqual([
      { event: "update", id: "7", retry: 3000, data: "first\n second" },
      { data: "" },
      { data: "plain" },
    ]);
  });

  test("follows the HTML standard's parsing rules", async () => {
    const { stream } = chunked([
      "﻿data: after a byte order mark\n\n",
      "retry: soon\nid: has\0null\ndata: ignored fields\n\n",
      "event: no data\n\n",
      "unknown: field\ndata: kept\n\n",
      "data: never finished",
    ]);
    expect(await collect(serverSentEvents(stream))).toEqual([
      { data: "after a byte order mark" },
      { data: "ignored fields" },
      { data: "kept" },
    ]);
  });

  test("reads a CRLF split between chunks as one line break", async () => {
    // Read as a CR and then an LF, the blank line between them would end the event early.
    expect(await collect(serverSentEvents(chunked(["data: a\r", "\ndata: b\r\n\r\n"]).stream))).toEqual([
      { data: "a\nb" },
    ]);
  });

  test("cancels the body when the loop stops early", async () => {
    const early = chunked(["data: a\n\ndata: b\n\n"]);
    for await (const event of serverSentEvents(early.stream)) {
      expect(event).toEqual({ data: "a" });
      break;
    }
    expect(early.cancelled()).toBe(true);
  });
});

describe("types from the document", () => {
  const client = createClient<paths>({
    baseUrl: "https://api.example.com",
    fetch: () => Promise.resolve(new Response('{"delta":"a"}\n')),
  });

  test("JSON Lines items are the itemSchema's type", async () => {
    const { data } = await client.POST("/chat", { body: { prompt: "hi" }, parseAs: "stream" });
    if (!data) return;
    for await (const chunk of jsonLines(data)) {
      expectTypeOf(chunk).toEqualTypeOf<{ delta: string; done?: boolean }>();
    }
  });

  test("an NDJSON schema written for one line types each line", async () => {
    const { data } = await client.POST("/chat/ndjson", { parseAs: "stream" });
    if (!data) return;
    for await (const chunk of jsonLines(data)) {
      expectTypeOf(chunk).toEqualTypeOf<{ delta: string; done?: boolean }>();
    }
  });

  test("server-sent events are the itemSchema's type", async () => {
    const { data } = await client.GET("/events", { parseAs: "stream" });
    if (!data) return;
    expectTypeOf(serverSentEvents(data)).toEqualTypeOf<
      AsyncGenerator<{ event?: string; data: string; id?: string; retry?: number }, void>
    >();
  });

  test("a stream the document doesn't describe as items stays a plain stream", async () => {
    const { data } = await client.GET("/download", { parseAs: "stream" });
    if (!data) return;
    expectTypeOf(data).toEqualTypeOf<NonNullable<Response["body"]>>();
    expectTypeOf(jsonLines(data)).toEqualTypeOf<AsyncGenerator<unknown, void>>();
    expectTypeOf(serverSentEvents(data)).toEqualTypeOf<AsyncGenerator<ServerSentEvent, void>>();
  });
});
