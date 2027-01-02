<script setup lang="ts">
import { createClient, type Middleware } from "openapi-typekit-fetch";
import type { paths } from "./api";

const logger: Middleware = {
  onRequest({ request }) {
    console.info(request.url);
  },
};

const client = createClient<paths>({ baseUrl: "/api" });
client.use(logger);
</script>

<template>
  <main>Pets</main>
</template>
