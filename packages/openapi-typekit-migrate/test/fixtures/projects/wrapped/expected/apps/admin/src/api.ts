import { createClient, type Middleware } from "openapi-typekit-fetch";

const auth: Middleware = {
  onRequest({ request }) {
    request.headers.set("Authorization", "Bearer token");
  },
};

export const client = createClient({ baseUrl: "/admin/api" });
client.use(auth);
