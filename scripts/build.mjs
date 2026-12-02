// 빌드: src → dist (app.js, app.css) + public 복사. `--serve`면 http://localhost:5173 에서 개발 서버 실행.
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const serve = process.argv.includes('--serve');
const BUILD = Date.now().toString(36);

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('public', 'dist', { recursive: true });
for (const f of ['dist/index.html', 'dist/sw.js']) {
  writeFileSync(f, readFileSync(f, 'utf8').replaceAll('__BUILD__', BUILD));
}

const options = {
  entryPoints: { app: 'src/main.tsx' },
  bundle: true,
  outdir: 'dist',
  format: 'esm',
  target: ['es2020', 'chrome90', 'safari15'],
  jsx: 'automatic',
  minify: !serve,
  sourcemap: true,
  define: {
    'process.env.NODE_ENV': serve ? '"development"' : '"production"',
    'process.env.GOOGLE_CLIENT_ID': JSON.stringify(process.env.GOOGLE_CLIENT_ID || ''),
  },
  logLevel: 'info',
};

if (serve) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: 'dist', port: 5173 });
  console.log(`개발 서버: http://localhost:${port}`);
} else {
  await esbuild.build(options);
  console.log(`빌드 완료 (dist, build ${BUILD})`);
}
