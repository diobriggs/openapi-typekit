import ts from "typescript";
import { describe, expect, test } from "vitest";
import {
  BOOLEAN,
  FALSE,
  type Member,
  NEVER,
  NULL,
  NUMBER,
  type PropertyName,
  type Statement,
  STRING,
  TRUE,
  type TypeNode,
  UNDEFINED,
  UNKNOWN,
  custom,
} from "../../src/ast/nodes.ts";
import { printStatements, printTypeText } from "../../src/ast/print.ts";

/*
 * The TypeScript printer is the specification: each tree is also built with the TypeScript factory, exactly as
 * openapi-typescript builds it, and both printers must produce the same text.
 */

const factory = ts.factory;

function toTsType(node: TypeNode): ts.TypeNode {
  switch (node.kind) {
    case "keyword":
      return factory.createKeywordTypeNode(KEYWORDS[node.name]);
    case "null":
      return factory.createLiteralTypeNode(factory.createNull());
    case "boolean":
      return factory.createLiteralTypeNode(node.value ? factory.createTrue() : factory.createFalse());
    case "number":
      return factory.createLiteralTypeNode(
        node.value < 0
          ? factory.createPrefixUnaryExpression(
              ts.SyntaxKind.MinusToken,
              factory.createNumericLiteral(Math.abs(node.value)),
            )
          : factory.createNumericLiteral(node.value),
      );
    case "text":
      // openapi-typescript passes an identifier where a type is expected for its string literal types.
      return factory.createIdentifier(node.text) as unknown as ts.TypeNode;
    case "custom":
      throw new Error("A hook's text has no TypeScript node to compare with; its own tests cover it.");
    case "string":
      return factory.createLiteralTypeNode(factory.createStringLiteral(node.value));
    case "reference":
      return factory.createTypeReferenceNode(
        factory.createIdentifier(node.name),
        node.typeArguments.length > 0 ? node.typeArguments.map(toTsType) : undefined,
      );
    case "indexed-access":
      return factory.createIndexedAccessTypeNode(toTsType(node.object), toTsType(node.index));
    case "type-literal":
      return factory.createTypeLiteralNode(node.members.map(toTsMember));
    case "union":
      return factory.createUnionTypeNode(node.types.map(toTsType));
    case "intersection":
      return factory.createIntersectionTypeNode(node.types.map(toTsType));
    case "array":
      return factory.createArrayTypeNode(toTsType(node.element));
    case "tuple":
      return factory.createTupleTypeNode(node.elements.map(toTsType));
    case "readonly":
      return factory.createTypeOperatorNode(ts.SyntaxKind.ReadonlyKeyword, toTsType(node.type));
    case "rest":
      return factory.createRestTypeNode(toTsType(node.type));
  }
}

const KEYWORDS = {
  string: ts.SyntaxKind.StringKeyword,
  number: ts.SyntaxKind.NumberKeyword,
  boolean: ts.SyntaxKind.BooleanKeyword,
  unknown: ts.SyntaxKind.UnknownKeyword,
  never: ts.SyntaxKind.NeverKeyword,
  undefined: ts.SyntaxKind.UndefinedKeyword,
} as const;

function toTsName(name: PropertyName): ts.PropertyName {
  switch (name.kind) {
    case "identifier":
      return factory.createIdentifier(name.text);
    case "numeric":
      return factory.createNumericLiteral(name.text);
    case "string":
      return factory.createStringLiteral(name.value);
  }
}

function modifiers(readonly: boolean): ts.Modifier[] {
  return readonly ? [factory.createModifier(ts.SyntaxKind.ReadonlyKeyword)] : [];
}

function toTsMember(member: Member): ts.TypeElement {
  if (member.kind === "index-signature") {
    return factory.createIndexSignature(
      modifiers(member.readonly),
      [
        factory.createParameterDeclaration(
          undefined,
          undefined,
          factory.createIdentifier(member.parameterName),
          undefined,
          toTsType(member.parameterType),
        ),
      ],
      toTsType(member.type),
    );
  }
  const signature = factory.createPropertySignature(
    modifiers(member.readonly),
    toTsName(member.name),
    member.optional ? factory.createToken(ts.SyntaxKind.QuestionToken) : undefined,
    toTsType(member.type),
  );
  for (const comment of member.comments) {
    ts.addSyntheticLeadingComment(signature, ts.SyntaxKind.MultiLineCommentTrivia, comment, true);
  }
  return signature;
}

const EXPORT = [factory.createModifier(ts.SyntaxKind.ExportKeyword)];

function toTsStatement(statement: Statement): ts.Statement {
  switch (statement.kind) {
    case "interface":
      return factory.createInterfaceDeclaration(
        EXPORT,
        statement.name,
        undefined,
        undefined,
        statement.members.map(toTsMember),
      );
    case "type-alias":
      return factory.createTypeAliasDeclaration(EXPORT, statement.name, undefined, toTsType(statement.type));
    case "enum":
      return factory.createEnumDeclaration(
        EXPORT,
        statement.name,
        statement.members.map((member) => {
          const node = factory.createEnumMember(member.name, valueExpression(member.value));
          if (member.comment !== undefined) {
            ts.addSyntheticLeadingComment(node, ts.SyntaxKind.SingleLineCommentTrivia, member.comment, true);
          }
          return node;
        }),
      );
    case "const":
      return factory.createVariableStatement(
        EXPORT,
        factory.createVariableDeclarationList(
          [
            factory.createVariableDeclaration(
              statement.name,
              undefined,
              toTsType(statement.type),
              factory.createArrayLiteralExpression(statement.values.map(valueExpression)),
            ),
          ],
          ts.NodeFlags.Const,
        ),
      );
    case "text":
      throw new Error("Printed declarations have no TypeScript equivalent to compare with.");
  }
}

function valueExpression(value: string | number): ts.Expression {
  if (typeof value === "string") return factory.createStringLiteral(value);
  return value < 0
    ? factory.createPrefixUnaryExpression(ts.SyntaxKind.MinusToken, factory.createNumericLiteral(Math.abs(value)))
    : factory.createNumericLiteral(value);
}

function printWithTypeScript(statements: readonly Statement[]): string {
  const sourceFile = ts.createSourceFile("openapi-ts.ts", "", ts.ScriptTarget.ESNext, false, ts.ScriptKind.TS);
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: false });
  return printer.printFile(factory.updateSourceFile(sourceFile, statements.map(toTsStatement)));
}

function expectSameAsTypeScript(statements: readonly Statement[]): void {
  expect(printStatements(statements)).toBe(printWithTypeScript(statements));
}

const alias = (type: TypeNode): Statement => ({ kind: "type-alias", name: "T", type });
const prop = (name: string, type: TypeNode, extra: Partial<Extract<Member, { kind: "property" }>> = {}): Member => ({
  kind: "property",
  name: { kind: "identifier", text: name },
  optional: false,
  readonly: false,
  type,
  comments: [],
  ...extra,
});
const literal = (members: Member[]): TypeNode => ({ kind: "type-literal", members });
const unionOf = (...types: TypeNode[]): TypeNode => ({ kind: "union", types });
const intersectionOf = (...types: TypeNode[]): TypeNode => ({ kind: "intersection", types });

describe("printStatements", () => {
  test("prints keywords and literals", () => {
    expectSameAsTypeScript(
      [STRING, NUMBER, BOOLEAN, UNKNOWN, NEVER, UNDEFINED, NULL, TRUE, FALSE]
        .map(alias)
        .concat([
          alias({ kind: "number", value: -1.5 }),
          alias({ kind: "number", value: 1e21 }),
          alias({ kind: "text", text: JSON.stringify('say "hi"\n') }),
          alias({ kind: "string", value: 'caf\u00e9 \u2028 \0 \u00012 \t\\"' }),
        ]),
    );
  });

  test("parenthesizes unions and intersections where TypeScript does", () => {
    expectSameAsTypeScript([
      alias(unionOf(intersectionOf(STRING, NUMBER), unionOf(NULL, BOOLEAN))),
      alias(intersectionOf(unionOf(STRING, NUMBER), literal([prop("a", STRING)]))),
      alias({ kind: "array", element: unionOf(STRING, NULL) }),
      alias({ kind: "array", element: { kind: "array", element: intersectionOf(STRING, NUMBER) } }),
      alias({ kind: "indexed-access", object: unionOf(STRING, NUMBER), index: { kind: "string", value: "x" } }),
      alias({ kind: "tuple", elements: [unionOf(STRING, NULL), literal([])] }),
      alias({ kind: "reference", name: "Omit", typeArguments: [STRING, unionOf({ kind: "text", text: '"a"' })] }),
    ]);
  });

  test("prints interfaces, nested type literals, index signatures and property names", () => {
    expectSameAsTypeScript([
      {
        kind: "interface",
        name: "paths",
        members: [
          prop("a", literal([prop("b", unionOf(literal([prop("c", STRING)]), NULL), { optional: true })])),
          {
            kind: "property",
            name: { kind: "string", value: "/pets/{id}" },
            optional: true,
            readonly: true,
            type: NEVER,
            comments: [],
          },
          {
            kind: "property",
            name: { kind: "numeric", text: "200" },
            optional: false,
            readonly: false,
            type: UNKNOWN,
            comments: [],
          },
          { kind: "index-signature", parameterName: "key", parameterType: STRING, readonly: true, type: UNKNOWN },
        ],
      },
      { kind: "interface", name: "empty", members: [] },
      alias(literal([])),
    ]);
  });

  test("lays out block comments as TypeScript does", () => {
    const comments = [
      "* single line ",
      "*\n * @description first\n *     second\n * @default 1\n ",
      "*\n * tabs\there\n\t * and\r\n *   crlf\r * cr\u2028 * separator\n *\n   \n ",
      "* ends with star *\\/ ",
    ];
    expectSameAsTypeScript([
      {
        kind: "interface",
        name: "x",
        members: comments.map((comment, index) =>
          prop(`p${String(index)}`, literal([prop("inner", STRING, { comments: [comment] })]), {
            comments: [comment, comment],
          }),
        ),
      },
    ]);
  });

  test("prints a hook's type as written, in parentheses unless no neighboring operator can change it", () => {
    const simple = [
      "Date",
      "Temporal.Instant",
      '"a|b"',
      "'x'",
      "1.5",
      "2e3",
      "Set<string>",
      "Map<string, () => void>",
      "Record<`a${string}`, { b: 'x' | 'y' }>",
      "{ a: string | number }",
      "[A, B | C]",
      "(A | B)",
      "A[]",
      'T["a" | "b"][number]',
      "`id-${number}`",
    ];
    for (const text of simple) {
      expect(printTypeText(unionOf(custom(text), NULL))).toBe(`${text} | null`);
      expect(printTypeText({ kind: "array", element: custom(text) })).toBe(`${text}[]`);
    }
    const compound = [
      "A | B",
      "keyof T",
      "() => void",
      "-1",
      '"open',
      "A extends B ? C : D",
      "Set<string",
      "A]",
      "Set<string> | null",
      "{ a: string }[] & B",
      "typeof x",
      " Date",
    ];
    for (const text of compound) {
      expect(printTypeText(unionOf(custom(text), NULL))).toBe(`(${text}) | null`);
      expect(printTypeText({ kind: "intersection", types: [custom(text), UNKNOWN] })).toBe(`(${text}) & unknown`);
      expect(printTypeText({ kind: "array", element: custom(text) })).toBe(`(${text})[]`);
      expect(printTypeText({ kind: "readonly", type: custom(text) })).toBe(`readonly (${text})`);
    }
    expect(printTypeText(custom("A | B"))).toBe("A | B");
    // Lines after the first are indented to where the text lands, except line breaks inside template literal types.
    const nested = (text: string) => printTypeText(literal([prop("a", literal([prop("b", custom(text))]))]));
    expect(nested("Wrap<{\n    x: string;\n\n}>")).toBe(
      "{\n    a: {\n        b: Wrap<{\n            x: string;\n\n        }>;\n    };\n}",
    );
    expect(nested("`line\n${A extends {\n} ? `x\ny` : B}\n` | {\n}")).toBe(
      "{\n    a: {\n        b: `line\n${A extends {\n        } ? `x\ny` : B}\n` | {\n        };\n    };\n}",
    );
    expect(nested("Wrap<{\n    /**\n     * it's `\n     */\n    x: 1;\n}>")).toBe(
      "{\n    a: {\n        b: Wrap<{\n            /**\n             * it's `\n             */\n            x: 1;\n        }>;\n    };\n}",
    );
    expect(nested("'it\\'s' // don't `\n| \"a`\" /* ` */\n| C")).toBe(
      "{\n    a: {\n        b: 'it\\'s' // don't `\n        | \"a`\" /* ` */\n        | C;\n    };\n}",
    );
    expect(printTypeText(literal([prop("when", custom("Date | string"))]))).toBe("{\n    when: Date | string;\n}");
    expect(printTypeText(unionOf(STRING, UNDEFINED))).toBe("string | undefined");
  });

  test("prints enums and value arrays", () => {
    expectSameAsTypeScript([
      {
        kind: "enum",
        name: "UserStatus",
        form: "enum",
        members: [
          { name: "active", value: "active", comment: " Active one" },
          { name: "in_review", value: "in-review", comment: undefined },
          { name: '"weird name"', value: "caf\u00e9 \u2028", comment: " Two\nlines" },
          { name: "ValueMinus2", value: -2, comment: undefined },
          { name: "Value1_5", value: 1.5, comment: " last" },
        ],
      },
      { kind: "enum", name: "Empty", members: [], form: "enum" },
      {
        kind: "const",
        name: "statusValues",
        type: { kind: "reference", name: "ReadonlyArray", typeArguments: [STRING] },
        values: ["a", -1, 2, "\u00e9"],
      },
      { kind: "const", name: "none", type: STRING, values: [] },
    ]);
  });

  test("matches TypeScript on random trees", () => {
    const random = seededRandom(0x7e57);
    for (let round = 0; round < 3000; round += 1) {
      expectSameAsTypeScript([randomStatement(random), randomStatement(random)]);
    }
  });
});

// Seeded random trees, so a failure reproduces.

type Random = () => number;

function seededRandom(seed: number): Random {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: Random, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("pick() needs at least one item");
  return item;
}

const PIECES = [
  "a",
  "Z",
  "_",
  "$",
  "0",
  " ",
  '"',
  "\\",
  "\n",
  "\r",
  "\r\n",
  "\t",
  "\0",
  "\u2028",
  "\u0085",
  "\u00e9",
  "\u{1f600}",
];
const MORE_PIECES = [...PIECES, "*/", "/*", "\u00a0", "\v", "\u0001", "\f", "\b", "\u200b", " * ", "\n * ", "*"];

function randomString(random: Random, pieces: readonly string[] = PIECES): string {
  return Array.from({ length: Math.floor(random() * 6) }, () => pick(random, pieces)).join("");
}

function randomType(random: Random, depth: number): TypeNode {
  const leaves: (() => TypeNode)[] = [
    () => pick(random, [STRING, NUMBER, BOOLEAN, UNKNOWN, NEVER, UNDEFINED, NULL, TRUE, FALSE]),
    () => ({ kind: "number", value: pick(random, [0, 1, -1, 1.5, -2.25, 1e21, -1e-7, -0, 42]) }),
    () => ({ kind: "text", text: JSON.stringify(randomString(random)) }),
    () => ({ kind: "string", value: randomString(random) }),
    () => ({ kind: "reference", name: pick(random, ["components", "Record", "operations"]), typeArguments: [] }),
  ];
  if (depth <= 0) return pick(random, leaves)();
  const children = (): TypeNode[] =>
    Array.from({ length: 1 + Math.floor(random() * 3) }, () => randomType(random, depth - 1));
  const composites: (() => TypeNode)[] = [
    () => ({ kind: "union", types: children() }),
    () => ({ kind: "intersection", types: children() }),
    () => ({ kind: "array", element: randomType(random, depth - 1) }),
    () => ({ kind: "tuple", elements: random() < 0.2 ? [] : children() }),
    () => ({ kind: "readonly", type: { kind: "array", element: randomType(random, depth - 1) } }),
    () => ({
      kind: "tuple",
      elements: [
        randomType(random, depth - 1),
        { kind: "rest", type: { kind: "array", element: randomType(random, depth - 1) } },
      ],
    }),
    () => ({
      kind: "indexed-access",
      object: randomType(random, depth - 1),
      index: { kind: "string", value: randomString(random) },
    }),
    () => ({ kind: "reference", name: "Record", typeArguments: [STRING, randomType(random, depth - 1)] }),
    () => ({ kind: "type-literal", members: random() < 0.2 ? [] : randomMembers(random, depth - 1) }),
  ];
  return pick(random, random() < 0.3 ? leaves : composites)();
}

function randomName(random: Random): PropertyName {
  return pick<() => PropertyName>(random, [
    () => ({ kind: "identifier", text: pick(random, ["a", "_b", "$c", "d1"]) }),
    () => ({ kind: "numeric", text: pick(random, ["0", "200", "1.5"]) }),
    () => ({ kind: "string", value: randomString(random) }),
  ])();
}

function randomMembers(random: Random, depth: number): Member[] {
  return Array.from({ length: 1 + Math.floor(random() * 3) }, () =>
    random() < 0.15
      ? {
          kind: "index-signature",
          parameterName: "key",
          parameterType: STRING,
          readonly: random() < 0.5,
          type: randomType(random, depth),
        }
      : {
          kind: "property",
          name: randomName(random),
          optional: random() < 0.5,
          readonly: random() < 0.3,
          type: randomType(random, depth),
          comments: Array.from({ length: random() < 0.6 ? 0 : Math.ceil(random() * 2) }, () =>
            randomString(random, MORE_PIECES),
          ),
        },
  );
}

function randomStatement(random: Random): Statement {
  return random() < 0.5
    ? { kind: "interface", name: "I", members: random() < 0.1 ? [] : randomMembers(random, 3) }
    : alias(randomType(random, 3));
}
