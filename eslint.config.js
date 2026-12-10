import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    files: ["src/**/*.ts"],
    ignores: ["src/**/*.d.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    linterOptions: { noInlineConfig: true },
    rules: {
      "max-params": ["error", 4],
      "max-depth": ["error", 2],
      "no-nested-ternary": "error",
      "capitalized-comments": ["error", "never"],
      "func-style": ["error", "expression"],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        { assertionStyle: "never" },
      ],
      "@typescript-eslint/ban-ts-comment": "error",
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/no-unnecessary-condition": "error",
      "@typescript-eslint/no-unused-vars": "error",
      "no-restricted-syntax": [
        "error",
        { selector: "ThrowStatement", message: "No throws in our own code." },
        { selector: "ExportDefaultDeclaration", message: "Use named exports." },
        {
          selector:
            ":function :matches(FunctionDeclaration, VariableDeclarator > :function.init)",
          message: "No functions inside functions.",
        },
      ],
    },
  },
  {
    files: ["src/engine/assets/Assets.ts"],
    linterOptions: {
      noInlineConfig: false,
      reportUnusedDisableDirectives: "error",
    },
  },
);
