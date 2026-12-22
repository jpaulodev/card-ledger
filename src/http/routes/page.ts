import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';

const WEB = new URL('../../../web/', import.meta.url);

/** The whole page (SPEC A12). Only these files are served, so no path from a URL reaches disk. */
const FILES = [
  'index.html',
  'styles.css',
  'tools.css',
  'app.js',
  'view.js',
  'send.js',
  'chaos-view.js',
  'chaos.js',
  'chaos-plan.js',
  'api.js',
  'money.js',
];

const TYPES = [
  ['.html', 'text/html'],
  ['.css', 'text/css'],
  ['.js', 'text/javascript'],
] as const;

export function registerPageRoutes(app: FastifyInstance): void {
  for (const file of FILES) {
    const type = TYPES.find(([extension]) => file.endsWith(extension))?.[1];
    const content = readFileSync(new URL(file, WEB));
    app.get(file === 'index.html' ? '/' : `/${file}`, async (_request, reply) =>
      reply
        .type(`${type}; charset=utf-8`)
        .header('cache-control', 'no-cache')
        .header('content-security-policy', "default-src 'self'; img-src data:")
        .send(content),
    );
  }
}
