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

  test("ends lines at LF only, as JSON Lines does: a CR is whitespace inside a value", async () => {
    expect(await collect(jsonLines(chunked(['{"delta":\r"a"}\r\n', '{"delta":"b"}\n']).stream))).toEqual([
      { delta: "a" },
      { delta: "b" },
    ]);
  });

  test("reads a long line in time that grows with its length, not its square", async () => {
    const size = 4 * 1024 * 1024;
    const bytes = new TextEncoder().encode(`{"delta":"${"a".repeat(size)}"}\n`);
    let offset = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) controller.close();
        else controller.enqueue(bytes.subarray(offset, (offset += 256)));
      },
    });
    const start = performance.now();
    const lines = await collect(jsonLines<{ delta: string }>(stream));
    // Read once, a 4 MB line in 256-byte chunks takes tens of milliseconds; read again at every chunk, it took seconds.
    expect(performance.now() - start).toBeLessThan(1000);
    expect(lines.map(({ delta }) => delta.length)).toEqual([size]);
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

  test("a body that fails partway rejects with its error and is released", async () => {
    const failure = new TypeError("terminated");
    let sent = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (sent) controller.error(failure);
          else controller.enqueue(new TextEncoder().encode('{"delta":"a"}\n'));
          sent = true;
        },
      },
      new CountQueuingStrategy({ highWaterMark: 0 }),
    );
    const received: unknown[] = [];
    await expect(
      (async () => {
        for await (const chunk of jsonLines(stream)) received.push(chunk);
      })(),
    ).rejects.toBe(failure);
    expect(received).toEqual([{ delta: "a" }]);
    expect(stream.locked).toBe(false);
  });

  test("a loop that throws cancels the body, and its own error is the one thrown", async () => {
    const body = chunked(['{"delta":"a"}\n{"delta":"b"}\n']);
    const mistake = new Error("the loop's own");
    await expect(
      (async () => {
        for await (const chunk of jsonLines(body.stream)) {
          expect(chunk).toEqual({ delta: "a" });
          throw mistake;
        }
      })(),
    ).rejects.toBe(mistake);
    expect(body.cancelled()).toBe(true);
  });
});

describe("serverSentEvents", () => {
  test("gives each event its data and type, and the stream's last event ID and reconnection time", async () => {
    const { stream } = chunked([
      ": a comment\n",
      "event: update\nid: 7\nretry: 3000\ndata: first\ndata:  second\n\n",
      "data\n\n",
      "data:plain\r\n\r",
      "\n",
    ]);
    expect(await collect(serverSentEvents(stream))).toEqual([
      { event: "update", id: "7", retry: 3000, data: "first\n second" },
      { id: "7", retry: 3000, data: "" },
      { id: "7", retry: 3000, data: "plain" },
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

  test("keeps an ID or reconnection time set in a block without data, and an empty ID clears it", async () => {
    const { stream } = chunked(["retry: 5000\n\n", "id: 42\n\n", "data: x\n\n", "data: y\nid:\n\n"]);
    expect(await collect(serverSentEvents(stream))).toEqual([
      { id: "42", retry: 5000, data: "x" },
      { retry: 5000, data: "y" },
    ]);
  });

  test("an empty event type is no type, as for a message", async () => {
    const { stream } = chunked(["event:\ndata: x\n\n", "event: a\nevent\ndata: y\n\n"]);
    expect(await collect(serverSentEvents(stream))).toEqual([{ data: "x" }, { data: "y" }]);
  });

  test("gives an event that CRs end as soon as its chunk arrives, not when the next one does", async () => {
    const chunks = ["data: a\r\r", "\ndata: b\r\r"];
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          const chunk = chunks[pulled];
          pulled += 1;
          if (chunk === undefined) controller.close();
          else controller.enqueue(new TextEncoder().encode(chunk));
        },
      },
      new CountQueuingStrategy({ highWaterMark: 0 }),
    );
    const received: { data: string; pulled: number }[] = [];
    for await (const event of serverSentEvents(stream)) received.push({ data: event.data, pulled });
    // The LF after the CR that ended the first event is part of that line break, not a blank line of its own.
    expect(received).toEqual([
      { data: "a", pulled: 1 },
      { data: "b", pulled: 2 },
    ]);
  });

  test("an LF after a split CRLF is a line break of its own", async () => {
    // CR, then the CRLF's LF alone, then the blank line's LF: the event ends.
    expect(await collect(serverSentEvents(chunked(["data: a\r", "\n", "", "\n"]).stream))).toEqual([{ data: "a" }]);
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

  test("events whose schema describes their data, as before OpenAPI 3.2, are plain events", async () => {
    const { data } = await client.GET("/events/described-before-3.2", { parseAs: "stream" });
    if (!data) return;
    expectTypeOf(serverSentEvents(data)).toEqualTypeOf<AsyncGenerator<ServerSentEvent, void>>();
  });

  test("events without a schema are plain events", async () => {
    const { data } = await client.GET("/events/undescribed", { parseAs: "stream" });
    if (!data) return;
    expectTypeOf(serverSentEvents(data)).toEqualTypeOf<AsyncGenerator<ServerSentEvent, void>>();
    expectTypeOf(jsonLines(data)).toEqualTypeOf<AsyncGenerator<unknown, void>>();
  });

  test("a media type with parameters still types its items", async () => {
    const { data } = await client.POST("/chat/charset", { parseAs: "stream" });
    if (!data) return;
    expectTypeOf(jsonLines(data)).toEqualTypeOf<AsyncGenerator<{ delta: string; done?: boolean }, void>>();
  });

  test("a response in either format gives each helper its own items", async () => {
    const { data } = await client.GET("/chat/either", { parseAs: "stream" });
    if (!data) return;
    expectTypeOf(jsonLines(data)).toEqualTypeOf<AsyncGenerator<{ delta: string; done?: boolean }, void>>();
    expectTypeOf(serverSentEvents(data)).toEqualTypeOf<AsyncGenerator<{ event: "chunk"; data: string }, void>>();
  });

  test("a success without content beside the stream keeps its items typed", async () => {
    const { data } = await client.GET("/chat/or-nothing", { parseAs: "stream" });
    if (!data) return;
    expectTypeOf(jsonLines(data)).toEqualTypeOf<AsyncGenerator<{ delta: string; done?: boolean }, void>>();
  });

  test("an event type must have the fields an event has", () => {
    const body = chunked([]).stream;
    // @ts-expect-error -- an event's data is a string, never a number
    expectTypeOf(serverSentEvents<{ data: number }>(body)).toBeObject();
  });

  test("a stream the document doesn't describe as items stays a plain stream", async () => {
    const { data } = await client.GET("/download", { parseAs: "stream" });
    if (!data) return;
    expectTypeOf(data).toEqualTypeOf<NonNullable<Response["body"]>>();
    expectTypeOf(jsonLines(data)).toEqualTypeOf<AsyncGenerator<unknown, void>>();
    expectTypeOf(serverSentEvents(data)).toEqualTypeOf<AsyncGenerator<ServerSentEvent, void>>();
  });
});
