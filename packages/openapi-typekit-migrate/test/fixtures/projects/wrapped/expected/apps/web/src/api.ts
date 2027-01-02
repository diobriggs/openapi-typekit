import createClient from "openapi-fetch";
import type { MediaType } from "openapi-typescript-helpers";
import { createQueryHook } from "swr-openapi";

const client = createClient({ baseUrl: "/api" });

export const useQuery = createQueryHook(client, "pets");
export type Json = MediaType;
