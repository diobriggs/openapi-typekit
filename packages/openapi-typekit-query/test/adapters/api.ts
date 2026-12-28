import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient, type QueryData } from "openapi-typekit-query";
import type { components, paths } from "../schemas/api.ts";
import type { paths as distinctPaths } from "../schemas/distinct.ts";

/*
 * What the adapter files share. They're type-checked, never run: each adapter's hooks need a component of its framework
 * to run in. They prove the foundation's options go into every TanStack adapter without casts, typed.
 */

export const api = createClient(createFetchClient<paths>({ baseUrl: "https://api.example.com" }));

/** A client for a document whose operations each have their own types, every param of its list operations optional. */
export const distinct = createClient(createFetchClient<distinctPaths>({ baseUrl: "https://api.example.com" }));

export type Post = components["schemas"]["Post"];

/** What the PATCH of a post resolves to. */
export type PatchedPost = QueryData<paths, "patch", "/blogposts/{post_id}">;

export interface Page {
  items?: number[];
  nextPage?: number;
}

export const postInit = { params: { path: { post_id: "1" } } };

export const pageInit = { params: { query: { limit: 10 } } };

export const newPost = { body: { title: "Hello", body: "World", publish_date: 1 } };
