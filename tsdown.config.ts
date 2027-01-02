import { defineConfig } from 'tsdown'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { fileURLToPath } from 'node:url'

export default defineConfig([
  {
    entry: { host: 'src/host/index.ts', shared: 'src/shared/index.ts', remote: 'src/shared/remote.ts',
      extract: 'src/host/knowledge/extract.ts' },
    format: 'esm',
    platform: 'node',
    dts: false,
    clean: false,
    external: [/^@deepseek-ai\//],
    outExtensions: () => ({ js: '.js' }),
    plugins: [
      {
        name: 'lower-standard-remote-decorators',
        transform(source, id) {
          if (!id.replaceAll('\\', '/').endsWith('/src/host/index.ts')) return
          return ts.transpileModule(source, {
            compilerOptions: {
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.ESNext,
              verbatimModuleSyntax: true,
            },
          }).outputText
        },
      },
    ],
  },
  {
    entry: { 'office-viewer': 'src/client/workbench/office/Viewer.tsx' },
    format: 'iife',
    platform: 'browser',
    clean: false,
    dts: false,
    minify: { compress: false, mangle: true, codegen: true },
    noExternal: [/.*/],
    define: { 'process.env.NODE_ENV': '"production"' },
    inputOptions: { moduleTypes: { '.css': 'text' } },
    outputOptions: { inlineDynamicImports: true,
      banner: ['react','react-dom','three'].map(pkg => '/*! ' + readFileSync(new URL('./node_modules/' + pkg + '/LICENSE',import.meta.url),'utf8') + ' */').join('\n'),
    },
    outExtensions: () => ({ js: '.js' }),
  },
  {
    entry: { client: 'src/client/index.ts' },
    format: 'cjs',
    platform: 'browser',
    dts: false,
    clean: false,
    external: [
      'react',
      'react-dom',
      'react/jsx-runtime',
      'zod',
      '@deepseek-ai/dsh-client-ui-primitives',
    ],
    noExternal: [
      'qrcode-generator',
      /^three(?:\/|$)/,
      'diff',
      /^semver\//,
      /^yaml/,
      '@deepseek-ai/dsh-agent-preset-registry/display',
      /^@deepseek-ai\/dsh-typert-protocol/,
    ],
    inputOptions: {
      moduleTypes: { '.css': 'text' },
      resolve: {
        alias: {
          yaml: fileURLToPath(new URL('./browser/index.js', import.meta.resolve('yaml/package.json'))),
        },
      },
    },
    outExtensions: () => ({ js: '.js' }),
    outputOptions: {
      inlineDynamicImports: true,
      banner:
        '/*! ' + readFileSync(new URL('./node_modules/three/LICENSE',import.meta.url),'utf8') + ' */\n' +
        "window.__ModuleLoader__.load({ id: '@descart/dsh-role-team', factory(require) { const exports = {}; const module = { exports };",
      footer: 'return module.exports; } });',
    },
  },
])
