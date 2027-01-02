import type { paths } from "@acme/api";
import createFetchClient from "openapi-fetch";
import createClient from "openapi-react-query";

const fetchClient = createFetchClient<paths>({ baseUrl: "/api" });

export const $api = createClient(fetchClient);
