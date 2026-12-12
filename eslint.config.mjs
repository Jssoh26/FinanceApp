import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  { ignores: ['.next/**', 'node_modules/**', 'public/pdf.worker.min.mjs', 'public/ocr/**', 'next-env.d.ts', 'test-results/**'] },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      // Statement contents must never reach logs; only warn/error with generic messages are allowed.
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
];

export default config;
