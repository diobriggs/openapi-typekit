import { mergeHeaders } from "openapi-fetch";

export const headers = mergeHeaders({ Accept: "application/json" }, { "X-App": "vue-app" });
