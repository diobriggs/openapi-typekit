/*
 * Reading a streamed response body item by item: JSON Lines (also NDJSON) and server-sent events, for a call made with
 * `parseAs: "stream"`. Its own entry point, openapi-typekit-fetch/stream, so a client that never streams doesn't carry
 * it.
 */

import type { ServerSentEvent, StreamOf } from "./types.ts";

export type { ServerSentEvent, StreamOf } from "./types.ts";

/** A body the helpers read: a response's body, carrying its items' types when the document describes them. */
type Body<Line, Event extends ServerSentEvent> = ReadableStream<Uint8Array> & StreamOf<Line, Event>;

/** JSON Lines end lines at LF; a CR before it is whitespace, which JSON allows. */
const LF = /\n/;

/** Server-sent events end lines at CRLF, LF or CR. */
const ANY_LINE_BREAK = /\r\n|\r|\n/;

/**
 * A server-sent event field: its name up to the first colon, and its value after the colon and one space. A line
 * without a colon is a name with an empty value; a comment, which starts with a colon, is a field without a name.
 */
const FIELD = /^([^:]*):? ?(.*)$/s;

/**
 * The lines of a body of UTF-8 text. A loop that stops early cancels the body, which ends the request; either way the
 * body is released when the loop ends.
 */
async function* textLines(body: ReadableStream<Uint8Array>, lineBreak: RegExp): AsyncGenerator<string, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  // Whether `pending` ends with a CR, which may be the first half of a CRLF.
  let held = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const text = decoder.decode(value, { stream: !done });
      pending += text;
      // Only new text, or a held CR, can end a line, so a long line is read once rather than at every chunk: reading
      // the end of `pending` itself would make the engine join its appended parts each time.
      if (done || held || lineBreak.test(text)) {
        // The CR waits for the next chunk, when there is one.
        held = !done && pending.endsWith("\r");
        const lines = (held ? pending.slice(0, -1) : pending).split(lineBreak);
        pending = (lines.pop() ?? "") + (held ? "\r" : "");
        yield* lines;
      }
      if (done) {
        if (pending) yield pending;
        return;
      }
    }
  } finally {
    try {
      // Cancelling a body that was read to its end does nothing.
      await reader.cancel();
    } finally {
      reader.releaseLock();
    }
  }
}

/** The items of a JSON Lines body, one JSON value per line; blank lines are skipped. */
export async function* jsonLines<Line = unknown>(body: Body<Line, ServerSentEvent>): AsyncGenerator<Line, void> {
  for await (const line of textLines(body, LF)) {
    if (line.trim()) yield JSON.parse(line) as Line;
  }
}

/**
 * The events of a server-sent events body, parsed as the HTML standard parses them. An event without data isn't
 * given, nor one the body ends in the middle of; an ID or reconnection time a block sets lasts for the stream, as the
 * standard keeps it. Reconnecting is the caller's: send the last event's `id` as the `Last-Event-ID` header, after
 * its `retry` milliseconds.
 */
export async function* serverSentEvents<Event extends ServerSentEvent = ServerSentEvent>(
  body: Body<unknown, Event>,
): AsyncGenerator<Event, void> {
  let data: string[] = [];
  let type = "";
  let id = "";
  let retry: number | undefined;
  for await (const line of textLines(body, ANY_LINE_BREAK)) {
    if (line === "") {
      if (data.length > 0) {
        const event: ServerSentEvent = { data: data.join("\n") };
        if (type) event.event = type;
        if (id) event.id = id;
        if (retry !== undefined) event.retry = retry;
        yield event as Event;
      }
      data = [];
      type = "";
      continue;
    }
    // Every line matches; a comment's empty name, like an unknown one, sets no field.
    const [, name, value = ""] = FIELD.exec(line) ?? [];
    if (name === "data") data.push(value);
    else if (name === "event") type = value;
    else if (name === "id" && !value.includes("\0")) id = value;
    else if (name === "retry" && /^\d+$/.test(value)) retry = Number(value);
  }
}
