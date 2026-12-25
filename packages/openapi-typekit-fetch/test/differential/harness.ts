/*
 * Shared pieces of the differential tests, which give openapi-fetch 0.17.0 and this package the same random calls and
 * compare what they send and return. Random calls aren't typed by a document, so both clients are driven through the
 * loose shape below.
 */

import createUpstreamClient from "openapi-fetch";
import { createClient } from "openapi-typekit-fetch";

/** A seeded pseudo-random generator (mulberry32), so every failure names a seed that reproduces it. */
export class Random {
  #state: number;

  constructor(seed: number) {
    this.#state = seed >>> 0;
  }

  /** A number in [0, 1). */
  next(): number {
    this.#state = (this.#state + 0x6d2b79f5) >>> 0;
    let value = this.#state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }

  /** A whole number in [0, max). */
  int(max: number): number {
    return Math.floor(this.next() * max);
  }

  /** One of the items; `undefined` is a valid item. */
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error("pick() needs a non-empty list");
    // The index is always in range, so the item is there even when it is `undefined`.
    return items[this.int(items.length)] as T;
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }
}

/** What a call resolves to, as the runtime returns it. */
export interface LooseResult {
  data?: unknown;
  error?: unknown;
  response: Response;
}

/** Either client, called through `request` with untyped arguments. */
export interface LooseClient {
  request(method: string, url: string, init?: Record<string, unknown>): Promise<LooseResult>;
  use(...middleware: unknown[]): void;
}

/** Both clients, created with the same options. */
export function createBoth(options: Record<string, unknown>): { ours: LooseClient; upstream: LooseClient } {
  return {
    ours: createClient(options),
    upstream: createUpstreamClient(options),
  };
}

/** A thrown value, as a comparable record. */
export function describeError(error: unknown): { name: string; message: string } | { value: unknown } {
  return error instanceof Error ? { name: error.name, message: error.message } : { value: error };
}

/** Runs the call, giving its result or what it threw. */
export async function settle<T>(call: () => Promise<T>): Promise<{ result: T } | { thrown: unknown }> {
  try {
    return { result: await call() };
  } catch (error) {
    return { thrown: describeError(error) };
  }
}

/** The random part of a multipart boundary, which differs between any two requests. */
const MULTIPART_BOUNDARY = /formdata-undici-\d+/g;
const withoutBoundary = (text: string): string => text.replace(MULTIPART_BOUNDARY, "formdata-undici-<random>");

/** A request as comparable data. */
export interface RequestSnapshot {
  readonly method: string;
  readonly url: string;
  /** Sorted by name. */
  readonly headers: readonly (readonly [string, string])[];
  /** The bytes as Latin-1 text, which keeps every byte. */
  readonly body: string;
}

/** Bytes as Latin-1 text, which keeps every byte. */
const latin1 = (bytes: ArrayBuffer | Uint8Array): string => new TextDecoder("latin1").decode(bytes);

/** A string body as a request snapshot holds it: its UTF-8 bytes as Latin-1 text. */
export const snapshotBody = (text: string): string => latin1(new TextEncoder().encode(text));

/**
 * A request as comparable data, with multipart boundaries made equal: a FormData body is multipart-encoded even when
 * the call sets another Content-Type.
 */
export async function snapshotRequest(request: Request): Promise<RequestSnapshot> {
  const headers = [...request.headers.entries()]
    .map(([name, value]): [string, string] => [name, withoutBoundary(value)])
    .sort(([a], [b]) => a.localeCompare(b));
  const body = withoutBoundary(latin1(await request.arrayBuffer()));
  return { method: request.method, url: request.url, headers, body };
}

/** A call's result as comparable data: bodies read as bytes, and the response as its status. */
export async function snapshotResult(result: LooseResult): Promise<Record<string, unknown>> {
  return {
    status: result.response.status,
    ...("data" in result ? { data: await comparable(result.data) } : {}),
    ...("error" in result ? { error: await comparable(result.error) } : {}),
  };
}

async function comparable(value: unknown): Promise<unknown> {
  if (value instanceof Blob) return { blob: [...new Uint8Array(await value.arrayBuffer())], type: value.type };
  if (value instanceof ArrayBuffer) return { arrayBuffer: [...new Uint8Array(value)] };
  if (value instanceof ReadableStream) return { stream: [...new Uint8Array(await new Response(value).arrayBuffer())] };
  return value;
}
