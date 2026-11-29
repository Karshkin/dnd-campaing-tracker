export default [{
  ignores: ["dist/**"],
}, {
  files: ["src/**/*.{js,jsx}", "tests/**/*.mjs"],
  languageOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
  rules: {
    "no-debugger": "error",
    "no-dupe-args": "error",
    "no-dupe-keys": "error",
    "no-redeclare": "error",
    "no-unreachable": "error",
  },
}];
