# Third-party notices

openapi-typekit-react-query keeps openapi-react-query's hooks, and parts of its code are adapted from it. Its license
follows. openapi-typekit-react-query itself is MIT licensed (see `LICENSE`); it depends on openapi-typekit-query, and
React, React Query and openapi-typekit-fetch are peers the app installs.

## openapi-react-query

The hooks' names and argument order, and the type names `OpenapiQueryClient`, `MethodResponse` and the `Use*Method`
types (`src/index.ts`), are adapted from openapi-react-query 0.5.4. Its test suite (`test/upstream`) and test helpers
(`test/fixtures/mock-server.ts`) are ported from it.
https://github.com/openapi-ts/openapi-typescript/tree/main/packages/openapi-react-query

```
MIT License

Copyright (c) 2023 Martin Paucot

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
