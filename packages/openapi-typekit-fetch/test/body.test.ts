import { describe, expect, expectTypeOf, test } from "vitest";
import { createClient, type FetchOptions, type HeadersOptions } from "openapi-typekit-fetch";

// How request bodies and headers are sent, where openapi-fetch 0.17.0 got them wrong.

interface paths {
  "/notes": {
    post: {
      parameters: { query?: never; header?: never; path?: never; cookie?: never };
      requestBody: {
        content: {
          "text/plain": string;
          "application/json": unknown;
          "application/x-www-form-urlencoded": Record<string, string>;
        };
      };
      responses: { 204: { headers: Record<string, unknown>; content?: never } };
    };
  };
}

/** The request a call sends, with its body as text. */
async function sent(
  init: FetchOptions<paths["/notes"]["post"]>,
  clientHeaders?: HeadersOptions,
): Promise<{ request: Request; body: string }> {
  let captured: Request | undefined;
  const client = createClient<paths>({
    baseUrl: "https://api.example.com",
    ...(clientHeaders === undefined ? {} : { headers: clientHeaders }),
    fetch: (request) => {
      captured = request;
      return Promise.resolve(new Response(null, { status: 204 }));
    },
  });
  await client.POST("/notes", init);
  if (!captured) throw new Error("no request was sent");
  return { request: captured, body: await captured.text() };
}

describe("string bodies (#2555, #2382)", () => {
  test.each(["text/plain", "text/csv", "text/plain; charset=utf-8"])("a %s string is sent as written", async (type) => {
    const { body } = await sent({ body: "a,b", headers: { "Content-Type": type } });
    expect(body).toBe("a,b");
  });

  test("a string under JSON, or no content type, is still JSON-encoded", async () => {
    expect((await sent({ body: "x", headers: { "Content-Type": "application/json" } })).body).toBe('"x"');
    expect((await sent({ body: "x" })).body).toBe('"x"');
  });
});

describe("URL-encoded bodies", () => {
  test("a form content type with parameters is still URL-encoded", async () => {
    const { body } = await sent({
      body: { a: "1", b: "two words" },
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
    });
    expect(body).toBe("a=1&b=two+words");
  });
});

describe("headers given as a list of pairs", () => {
  test("are sent by name", async () => {
    const { request } = await sent({ body: "x" }, [["X-Trace", "abc"]]);
    expect(request.headers.get("x-trace")).toBe("abc");
    expect(request.headers.has("0")).toBe(false);
  });
});

describe("client options", () => {
  test("a client-wide body can't reach calls: it isn't a client option, and each call sets its own", async () => {
    const methods: [string, string][] = [];
    const client = createClient<paths>({
      baseUrl: "https://api.example.com",
      // @ts-expect-error -- body isn't a client option
      body: "client-wide",
      fetch: async (request) => {
        methods.push([request.method, await request.text()]);
        return new Response(null, { status: 204 });
      },
    });
    const request = client.request as (method: string, url: string) => Promise<unknown>;
    await request("get", "/notes");
    await request("LINK", "/notes");
    expect(methods).toEqual([
      ["GET", ""],
      ["LINK", ""],
    ]);
  });
});

describe("multipart bodies (openapi-typescript #1214)", () => {
  interface uploadPaths {
    "/uploads": {
      post: {
        parameters: { query?: never; header?: never; path?: never; cookie?: never };
        requestBody: {
          content: {
            "multipart/form-data": {
              file: Blob;
              name: string;
              tags?: string[];
              meta?: { size: number };
              at?: Date;
              note?: string | null;
            };
          };
        };
        responses: { 204: { headers: Record<string, unknown>; content?: never } };
      };
    };
  }

  /** The request an upload sends, and its body read back as form data. */
  async function upload(
    init: Parameters<ReturnType<typeof createClient<uploadPaths>>["POST"]>[1],
    clientHeaders?: HeadersOptions,
  ) {
    let sent: Request | undefined;
    const client = createClient<uploadPaths>({
      baseUrl: "https://api.example.com",
      ...(clientHeaders === undefined ? {} : { headers: clientHeaders }),
      fetch: (request) => {
        sent = request;
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    });
    await client.POST("/uploads", init);
    if (!sent) throw new Error("no request was sent");
    return { request: sent, form: await sent.clone().formData() };
  }

  test("an object under a multipart/form-data Content-Type is sent as FormData", async () => {
    const { request, form } = await upload({
      body: {
        file: new File(["hello"], "hello.txt", { type: "text/plain" }),
        name: "notes",
        tags: ["a", "b"],
        meta: { size: 5 },
        at: new Date("2026-12-25T00:00:00.000Z"),
        note: null,
      },
      headers: { "Content-Type": "multipart/form-data" },
    });
    expect(request.headers.get("Content-Type")).toMatch(/^multipart\/form-data; boundary=/);
    const file = form.get("file");
    expect(file).toBeInstanceOf(File);
    expect(await (file as File).text()).toBe("hello");
    expect((file as File).name).toBe("hello.txt");
    expect(form.get("name")).toBe("notes");
    expect(form.getAll("tags")).toEqual(["a", "b"]);
    expect(form.get("meta")).toBe('{"size":5}');
    expect(form.get("at")).toBe("2026-12-25T00:00:00.000Z");
    expect(form.has("note")).toBe(false);
  });

  test("FormData is a body for a multipart operation, sent with fetch's own boundary", async () => {
    const data = new FormData();
    data.append("name", "notes");
    // A Content-Type set by hand can't know the boundary fetch picks, so it is left to fetch.
    const { request, form } = await upload({ body: data, headers: { "Content-Type": "multipart/form-data" } });
    expect(request.headers.get("Content-Type")).toMatch(/^multipart\/form-data; boundary=/);
    expect(form.get("name")).toBe("notes");
  });

  test.each([
    [
      "in mixed case, with parameters",
      { headers: { "Content-Type": "Multipart/Form-Data; charset=utf-8" } },
      undefined,
    ],
    ["as a Headers instance", { headers: new Headers({ "Content-Type": "multipart/form-data" }) }, undefined],
    ["on the client", {}, { "Content-Type": "multipart/form-data" }],
  ] as const)("the multipart Content-Type is read %s", async (_, init, clientHeaders) => {
    const { request, form } = await upload({ body: { file: new Blob(["x"]), name: "notes" }, ...init }, clientHeaders);
    expect(request.headers.get("Content-Type")).toMatch(/^multipart\/form-data; boundary=/);
    expect(form.get("name")).toBe("notes");
  });

  test("a class instance is sent as form data from its own properties", async () => {
    class Upload {
      readonly file: Blob;
      readonly name: string;
      constructor(file: Blob, name: string) {
        this.file = file;
        this.name = name;
      }
    }
    const { request, form } = await upload({
      body: new Upload(new Blob(["x"]), "notes"),
      headers: { "Content-Type": "multipart/form-data" },
    });
    expect(request.headers.get("Content-Type")).toMatch(/^multipart\/form-data; boundary=/);
    expect(form.get("file")).toBeInstanceOf(File);
    expect(form.get("name")).toBe("notes");
  });

  test("a Blob that isn't a File is a file part named blob, and an empty list sends no part", async () => {
    const { form } = await upload({
      body: { file: new Blob(["x"]), name: "notes", tags: [] },
      headers: { "Content-Type": "multipart/form-data" },
    });
    expect((form.get("file") as File).name).toBe("blob");
    expect(form.has("tags")).toBe(false);
  });

  test.each(["multipart/mixed", "application/json", "Multipart/Form-Data; boundary=chosen-by-hand"])(
    "FormData goes out with fetch's own Content-Type, not a hand-set %s",
    async (contentType) => {
      const data = new FormData();
      data.append("name", "notes");
      const { request, form } = await upload({ body: data, headers: { "Content-Type": contentType } });
      const sentType = request.headers.get("Content-Type");
      expect(sentType).toMatch(/^multipart\/form-data; boundary=/);
      expect(sentType).not.toBe(contentType);
      expect(form.get("name")).toBe("notes");
    },
  );

  test("a body serializer that returns FormData gets fetch's own Content-Type", async () => {
    const { request, form } = await upload({
      body: { file: new Blob(["x"]), name: "notes" },
      headers: { "Content-Type": "multipart/form-data" },
      // Typed by the operation's body, as in openapi-fetch's documented upload.
      bodySerializer(body) {
        const data = new FormData();
        data.append("name", body.name);
        return data;
      },
    });
    expect(request.headers.get("Content-Type")).toMatch(/^multipart\/form-data; boundary=/);
    expect(form.get("name")).toBe("notes");
  });

  test("a client-wide serializer sees a FormData body, as in openapi-fetch, and can add to it", async () => {
    let sent: Request | undefined;
    const client = createClient<uploadPaths>({
      baseUrl: "https://api.example.com",
      bodySerializer: (body) => {
        if (body instanceof FormData) body.append("csrf", "token");
        return body as FormData;
      },
      fetch: (request) => {
        sent = request;
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    });
    const data = new FormData();
    data.append("name", "notes");
    await client.POST("/uploads", { body: data });
    const form = await sent?.formData();
    expect(form?.get("name")).toBe("notes");
    expect(form?.get("csrf")).toBe("token");
  });

  test("a client-wide serializer that makes JSON of FormData sends it as JSON, as in openapi-fetch", async () => {
    let sent: Request | undefined;
    const client = createClient<uploadPaths>({
      baseUrl: "https://api.example.com",
      bodySerializer: (body) => JSON.stringify(body instanceof FormData ? Object.fromEntries(body) : body),
      fetch: (request) => {
        sent = request;
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    });
    const data = new FormData();
    data.append("name", "notes");
    await client.POST("/uploads", { body: data });
    expect(sent?.headers.get("Content-Type")).toBe("application/json");
    expect(await sent?.text()).toBe('{"name":"notes"}');
  });

  test("helpers built on a call's options compile, as with openapi-fetch", () => {
    const client = createClient<uploadPaths>();
    type Init = FetchOptions<uploadPaths["/uploads"]["post"]>;
    const multipart = { "Content-Type": "multipart/form-data" };
    // Never called: only the types are checked.
    const helpers = [
      (init: Omit<Init, "headers">) => client.POST("/uploads", { ...init, headers: multipart }),
      (init: Init) => {
        const { body, ...rest } = init;
        return client.POST("/uploads", { ...rest, body });
      },
      (body: Init["body"]) => client.POST("/uploads", { body, headers: multipart }),
    ];
    expectTypeOf(helpers).toBeArray();
  });

  test("FormData and Blob classes without a tag, such as React Native's, are still recognized", async () => {
    class TaglessFormData extends FormData {
      readonly [Symbol.toStringTag] = "Object";
    }
    class TaglessBlob extends Blob {
      readonly [Symbol.toStringTag] = "Object";
    }
    // What the client hands fetch is checked: Node 22's fetch itself reads FormData by its tag, as React Native's
    // fetch doesn't.
    let given: RequestInit | undefined;
    class GivenRequest extends Request {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, init);
        given = init;
      }
    }
    const data = new TaglessFormData();
    data.append("name", "notes");
    const client = createClient<uploadPaths>({
      baseUrl: "https://api.example.com",
      Request: GivenRequest,
      fetch: () => Promise.resolve(new Response(null, { status: 204 })),
    });
    await client.POST("/uploads", { body: data, headers: { "Content-Type": "multipart/form-data" } });
    expect(given?.body).toBe(data);
    expect(new Headers(given?.headers).has("Content-Type")).toBe(false);
    const sentFile = await upload({
      body: { file: new TaglessBlob(["x"]), name: "notes" },
      headers: { "Content-Type": "multipart/form-data" },
    });
    expect(sentFile.form.get("file")).toBeInstanceOf(File);
  });

  test("a class instance with its own tag is sent as form data too", async () => {
    class Tagged {
      readonly file = new Blob(["x"]);
      readonly name = "notes";
      readonly [Symbol.toStringTag] = "Tagged";
    }
    const { form } = await upload({ body: new Tagged(), headers: { "Content-Type": "multipart/form-data" } });
    expect(form.get("name")).toBe("notes");
  });

  test("an array body is sent as JSON, as openapi-fetch sends it", async () => {
    for (const body of [["a", "b"]]) {
      let sent: Request | undefined;
      const client = createClient<uploadPaths>({
        baseUrl: "https://api.example.com",
        fetch: (request) => {
          sent = request;
          return Promise.resolve(new Response(null, { status: 204 }));
        },
      });
      // The types don't allow one; a body typed loosely can still be one.
      await client.POST("/uploads", { body: body as never, headers: { "Content-Type": "multipart/form-data" } });
      expect(await sent?.text()).toBe(JSON.stringify(body));
    }
  });

  test("FormData is a body only where the request body can be multipart/form-data", () => {
    interface otherPaths {
      "/pets": {
        get: {
          parameters: { query?: never; header?: never; path?: never; cookie?: never };
          requestBody?: never;
          responses: { 204: { headers: Record<string, unknown>; content?: never } };
        };
        post: {
          parameters: { query?: never; header?: never; path?: never; cookie?: never };
          requestBody?: never;
          responses: { 204: { headers: Record<string, unknown>; content?: never } };
        };
        put: {
          parameters: { query?: never; header?: never; path?: never; cookie?: never };
          requestBody: { content: { "application/json": { name: string } } };
          responses: { 204: { headers: Record<string, unknown>; content?: never } };
        };
        patch: {
          parameters: { query?: never; header?: never; path?: never; cookie?: never };
          requestBody?: { content: { "multipart/form-data": { name?: string } } };
          responses: { 204: { headers: Record<string, unknown>; content?: never } };
        };
      };
    }
    const client = createClient<otherPaths>();
    const form = new FormData();
    // Never called: only the types are checked.
    const calls = () => [
      // @ts-expect-error -- a GET without a request body
      client.GET("/pets", { body: form }),
      // @ts-expect-error -- a POST without a request body
      client.POST("/pets", { body: form }),
      // @ts-expect-error -- a request body that is JSON only
      client.PUT("/pets", { body: form }),
      // An optional multipart body takes FormData and stays optional.
      client.PATCH("/pets", { body: form }),
      client.PATCH("/pets"),
    ];
    expectTypeOf(calls).toBeFunction();
  });
});

describe("bodies fetch sends as it is", () => {
  interface filePaths {
    "/files": {
      put: {
        parameters: { query?: never; header?: never; path?: never; cookie?: never };
        requestBody: { content: { "application/octet-stream": Blob } };
        responses: { 204: { headers: Record<string, unknown>; content?: never } };
      };
    };
  }

  /** The request a call sends, and its body as text. */
  async function put(init: Parameters<ReturnType<typeof createClient<filePaths>>["PUT"]>[1]) {
    let sent: Request | undefined;
    const client = createClient<filePaths>({
      baseUrl: "https://api.example.com",
      fetch: (request) => {
        sent = request;
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    });
    await client.PUT("/files", init);
    if (!sent) throw new Error("no request was sent");
    return { request: sent, text: await sent.text() };
  }

  const bytes = () => new TextEncoder().encode("bytes");

  test.each([
    ["a Blob", () => new Blob(["bytes"], { type: "image/png" }), "image/png"],
    ["an ArrayBuffer", () => bytes().buffer, null],
    ["a Uint8Array", bytes, null],
    [
      "a stream",
      () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes());
            controller.close();
          },
        }),
      null,
    ],
    [
      "URLSearchParams",
      () => new URLSearchParams({ name: "bytes" }),
      "application/x-www-form-urlencoded;charset=UTF-8",
    ],
  ] as const)("%s is sent as it is, with the Content-Type fetch gives it", async (name, body, type) => {
    // The document types the body as a Blob; the others are what fetch takes too.
    const { request, text } = await put({ body: body() as Blob });
    expect(text).toBe(name === "URLSearchParams" ? "name=bytes" : "bytes");
    expect(request.headers.get("Content-Type")).toBe(type);
  });

  test("a call's serializer still gets a Blob body, and its output the JSON Content-Type, as in openapi-fetch", async () => {
    const { request, text } = await put({
      body: new Blob(["bytes"]),
      bodySerializer: (blob) => new Blob(["sealed:", blob]),
    });
    expect(text).toBe("sealed:bytes");
    expect(request.headers.get("Content-Type")).toBe("application/json");
  });

  test("a Content-Type set by hand stays", async () => {
    const { request } = await put({
      body: new Blob(["bytes"], { type: "image/png" }),
      headers: { "Content-Type": "application/octet-stream" },
    });
    expect(request.headers.get("Content-Type")).toBe("application/octet-stream");
  });

  test("what a serializer makes of an object keeps the JSON Content-Type, as in openapi-fetch", async () => {
    // Compressed JSON, say: still JSON to a server that reads Content-Encoding first.
    const { request, body } = await sent({
      body: { rows: 1 },
      headers: { "Content-Encoding": "gzip" },
      bodySerializer: (value) => new TextEncoder().encode(JSON.stringify(value)),
    });
    expect(body).toBe('{"rows":1}');
    expect(request.headers.get("Content-Type")).toBe("application/json");
  });
});
