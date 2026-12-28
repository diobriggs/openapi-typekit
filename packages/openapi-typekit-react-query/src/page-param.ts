import type { OperationFor } from "openapi-typekit-fetch";
import type { HttpMethod } from "openapi-typekit-fetch/helpers";
import type { DocumentPaths, OperationPaths } from "openapi-typekit-query";

/** An operation's query params, which an infinite hook's object `init` can put the page param in. */
type QueryParams<Paths, Method, Path> =
  OperationFor<Paths[Path & keyof Paths], Method> extends { parameters: { query?: infer Query } }
    ? NonNullable<Query>
    : never;

/** The query params an infinite hook's page param can go in when its `init` is an object, by name. */
export type PageParamName<Paths, Method, Path> = [QueryParams<Paths, Method, Path>] extends [never]
  ? never
  : keyof QueryParams<Paths, Method, Path> & string;

/** Where an infinite hook's page param goes when its `init` is an object, as openapi-react-query takes it. */
export interface PageParamOption<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
> {
  /** One of the operation's query params. Default: `cursor`. */
  pageParamName?: PageParamName<Paths, Method, Path>;
}

/** An infinite query's `init` as openapi-typekit-query takes it: a function of the page param. */
export type PageFunction = (pageParam: unknown) => object | undefined;

type Fields = Readonly<Record<string, unknown>>;

function isPageFunction(init: object | undefined): init is PageFunction {
  return typeof init === "function";
}

function fieldsOf(value: unknown): Fields | undefined {
  return typeof value === "object" && value !== null ? (value as Fields) : undefined;
}

/**
 * An infinite hook's `init` and options as openapi-typekit-query takes them. A function `init` is passed as it is; an
 * object `init`, as openapi-react-query takes it, becomes a function that puts each page param in
 * `params.query[pageParamName]`, `cursor` by default. `pageParamName` isn't a TanStack option, so it's taken out.
 */
export function toPageFunction(init: object | undefined, options: object): { init: PageFunction; options: object } {
  const { pageParamName, ...infiniteOptions } = options as Fields;
  if (isPageFunction(init)) return { init, options: infiniteOptions };
  const name = typeof pageParamName === "string" ? pageParamName : "cursor";
  const call = fieldsOf(init);
  const params = fieldsOf(call?.params);
  return {
    init: (pageParam) => ({ ...call, params: { ...params, query: { ...fieldsOf(params?.query), [name]: pageParam } } }),
    options: infiniteOptions,
  };
}
