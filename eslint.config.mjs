import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: [
      "app/**/*.{ts,tsx}",
      "components/**/*.{ts,tsx}",
      "lib/**/*.{ts,tsx}",
    ],
    ignores: ["components/ui/link.tsx", "lib/nav.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/link",
              message: "Import Link from @/components/ui/link instead.",
            },
            {
              name: "next/navigation",
              importNames: ["useRouter", "usePathname"],
              message: "Import these from @/lib/nav instead.",
            },
          ],
        },
      ],
    },
  },
  {
    // ADR-0053: only the Executor reaches lib/data, so no other step of a call can act.
    files: [
      "lib/extensions/judge.ts",
      "lib/extensions/catalog.ts",
      "lib/extensions/host/*.ts",
    ],
    ignores: [
      "lib/extensions/host/executor*.ts",
      "lib/extensions/host/*test*.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/link",
              message: "Import Link from @/components/ui/link instead.",
            },
            {
              name: "next/navigation",
              importNames: ["useRouter", "usePathname"],
              message: "Import these from @/lib/nav instead.",
            },
          ],
          patterns: [
            {
              group: ["**/data/*", "@/lib/data/*"],
              message:
                "Only the Executor (lib/extensions/host/executor*.ts) imports lib/data.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([
    ".next/**",
    ".next.prev-*/**",
    "out/**",
    "build/**",
    "dist/**",
    "extensions/*/dist/**",
    "extensions/*/worker/**",
    ".scratch/**",
    ".fwm/**",
    "next-env.d.ts",
    "lib/agent/gen/**",
  ]),
]);

export default eslintConfig;
