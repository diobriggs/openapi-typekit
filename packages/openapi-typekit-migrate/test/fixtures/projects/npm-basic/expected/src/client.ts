import { createClient } from "openapi-typekit-fetch";
import type { MediaType } from "openapi-typekit-fetch/helpers";
import type { paths } from "./api";

export const client = createClient<paths>({ baseUrl: "https://api.example.com" });

export type Json = MediaType;
