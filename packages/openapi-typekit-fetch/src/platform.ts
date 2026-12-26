/*
 * Recognizing the platform's classes in what a caller passes, whether made in this realm or another, such as an iframe.
 */

/** The platform classes the client recognizes. */
type PlatformClass =
  | "ArrayBuffer"
  | "Blob"
  | "Date"
  | "File"
  | "FormData"
  | "Headers"
  | "ReadableStream"
  | "Request"
  | "Response"
  | "URLSearchParams";

/** What `fetch` sends as it is, besides views of an ArrayBuffer such as a Uint8Array. */
const SENT_AS_IS: readonly PlatformClass[] = [
  "FormData",
  "Blob",
  "File",
  "ArrayBuffer",
  "ReadableStream",
  "URLSearchParams",
];

/**
 * Whether a value is an instance of the global class `name`: by `instanceof` where the platform has the class, which
 * covers classes without a tag, such as React Native's FormData, or else by the tag every realm gives its instances,
 * which covers an iframe's.
 */
export function isInstance<Name extends PlatformClass>(
  value: unknown,
  name: Name,
): value is InstanceType<(typeof globalThis)[Name]> {
  const type: unknown = Reflect.get(globalThis, name);
  return (
    (typeof type === "function" && value instanceof type) ||
    Object.prototype.toString.call(value) === `[object ${name}]`
  );
}

/**
 * Whether `fetch` sends a body as it is, with the Content-Type it gives it: FormData, a Blob or File, an ArrayBuffer or
 * a view of one, a stream, or URLSearchParams.
 */
export function isSentAsIs(value: unknown): value is Exclude<BodyInit, string> {
  return ArrayBuffer.isView(value) || SENT_AS_IS.some((name) => isInstance(value, name));
}
