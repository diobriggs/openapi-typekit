/*
 * Reading a streamed response body item by item: JSON Lines (also NDJSON) and server-sent events, for a call made with
 * `parseAs: "stream"`. Its own entry point, openapi-typekit-fetch/stream, so a client that never streams doesn't carry
 * it.
 */

import type { StreamOf } from "./types.ts";

export type { StreamOf } from "./types.ts";

/** A server-sent event, with the fields its block set. */
export interface ServerSentEvent {
  data: string;
  event?: string;
  id?: string;
  retry?: number;
}

/** A body the helpers read: a response's body, carrying its items' type when the document describes them. */
type Body<Item> = ReadableStream<Uint8Array> & StreamOf<Item>;

const LINE_BREAK = /\r\n|\r|\n/;

/**
 * The lines of a body of UTF-8 text, each ended by CRLF, LF or CR. A loop that stops early cancels the body, which
 * ends the request. Either way the body is released when the loop ends.
 */
async function* textLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      // A CR at the end may be the first half of a CRLF, so it waits for the next chunk, when there is one.
      const end = !done && pending.endsWith("\r") ? pending.length - 1 : pending.length;
      const lines = pending.slice(0, end).split(LINE_BREAK);
      pending = (lines.pop() ?? "") + pending.slice(end);
      yield* lines;
      if (done) {
        finished = true;
        if (pending) yield pending;
        return;
      }
    }
  } finally {
    try {
      if (!finished) await reader.cancel();
    } finally {
      reader.releaseLock();
    }
  }
}

/** The items of a JSON Lines body, one JSON value per line; blank lines are skipped. */
export async function* jsonLines<Item = unknown>(body: Body<Item>): AsyncGenerator<Item, void> {
  for await (const line of textLines(body)) {
    if (line.trim()) yield JSON.parse(line) as Item;
  }
}

/**
 * The events of a server-sent events body, parsed as the HTML standard parses them. An event without data isn't
 * given, nor one the body ends in the middle of. Reconnecting is the caller's: send the last event's `id` as the
 * `Last-Event-ID` header.
 */
export async function* serverSentEvents<Event = ServerSentEvent>(body: Body<Event>): AsyncGenerator<Event, void> {
  let data: string[] = [];
  let fields: Omit<ServerSentEvent, "data"> = {};
  for await (const line of textLines(body)) {
    if (line === "") {
      if (data.length > 0) yield { ...fields, data: data.join("\n") } as Event;
      data = [];
      fields = {};
      continue;
    }
    if (line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const name = colon === -1 ? line : line.slice(0, colon);
    const raw = colon === -1 ? "" : line.slice(colon + 1);
    const value = raw.startsWith(" ") ? raw.slice(1) : raw;
    if (name === "data") data.push(value);
    else if (name === "event") fields.event = value;
    else if (name === "id" && !value.includes("\0")) fields.id = value;
    else if (name === "retry" && /^\d+$/.test(value)) fields.retry = Number(value);
  }
}
