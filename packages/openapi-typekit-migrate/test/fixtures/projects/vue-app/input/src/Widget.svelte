<script lang="ts">
  import createClient from "openapi-fetch";
  import type { paths } from "./api";

  const client = createClient<paths>({ baseUrl: "/api" });
</script>

<p>{client ? "Ready" : "Loading"}</p>
