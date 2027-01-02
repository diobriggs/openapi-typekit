import type { paths } from "@acme/api";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient } from "openapi-typekit-react-query";

const fetchClient = createFetchClient<paths>({ baseUrl: "/api" });

export const $api = createClient(fetchClient);
