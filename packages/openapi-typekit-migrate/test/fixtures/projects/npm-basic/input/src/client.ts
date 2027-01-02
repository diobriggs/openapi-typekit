import createClient from "openapi-fetch";
import type { MediaType } from "openapi-typescript-helpers";
import type { paths } from "./api";

export const client = createClient<paths>({ baseUrl: "https://api.example.com" });

export type Json = MediaType;
