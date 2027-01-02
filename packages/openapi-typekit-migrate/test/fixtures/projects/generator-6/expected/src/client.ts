import { createClient } from "openapi-typekit-fetch";
import type { paths } from "./api";

export const client = createClient<paths>({ baseUrl: "https://api.example.com" });
