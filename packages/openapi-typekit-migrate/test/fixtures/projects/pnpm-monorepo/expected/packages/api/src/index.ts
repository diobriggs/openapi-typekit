import type { FilterKeys, GetValueWithDefault } from "openapi-typekit-fetch/helpers";
import type { paths } from "./schema";

export type { paths };

export type PetResponse = FilterKeys<paths["/pets/{id}"]["get"]["responses"], 200>;
export type Fallback<T> = GetValueWithDefault<T, "content", never>;
