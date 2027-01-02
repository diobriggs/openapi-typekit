import { writeFileSync } from "node:fs";
import openapiTS, { astToString } from "openapi-typescript";
import ts from "typescript";

const DATE = ts.factory.createTypeReferenceNode(ts.factory.createIdentifier("Date"));

const ast = await openapiTS(new URL("../openapi.yaml", import.meta.url), {
  transform(schemaObject) {
    if (schemaObject.format === "date-time") return DATE;
    return undefined;
  },
});

writeFileSync(new URL("../src/api.d.ts", import.meta.url), astToString(ast));
