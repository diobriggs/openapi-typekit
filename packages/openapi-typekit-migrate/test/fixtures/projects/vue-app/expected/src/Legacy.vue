<script>
import { createClient } from "openapi-typekit-fetch";

export default {
  name: "Legacy",
  data: () => ({ client: createClient({ baseUrl: "/api" }) }),
};
</script>

<template>
  <p>Legacy</p>
</template>
