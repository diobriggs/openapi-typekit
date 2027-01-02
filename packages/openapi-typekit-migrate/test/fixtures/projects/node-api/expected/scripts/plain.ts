import openapiTS, { astToString } from "openapi-typekit";

const ast = await openapiTS(new URL("../openapi.yaml", import.meta.url), { defaultNonNullable: false });

process.stdout.write(astToString(ast));
