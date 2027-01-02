import { mergeHeaders } from "openapi-typekit-fetch";

export const headers = mergeHeaders({ Accept: "application/json" }, { "X-App": "vue-app" });
