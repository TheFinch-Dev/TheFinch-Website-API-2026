import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      ".api-build/**",
      "dist/**",
      ".local/**",
      "node_modules/**",
      "src/generated/**",
    ],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
);
