/**
 * ゲーム投稿サイト向けのビルド。`npm run build:portal` で dist-portal/ に出る。
 * 中身(index.html とその隣のファイル)をそのままZIPにして投稿する。本体サイトのビルドとは独立。
 */
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

function portalOnly(): Plugin {
  return {
    name: "type-burst-portal",
    enforce: "pre",
    resolveId(source) {
      return /\/behaviorTelemetry$/.test(source) ? r("src/portal/behaviorTelemetryStub.ts") : null;
    },
    transform(code, id) {
      if (!/\.tsx$/.test(id) || id.includes("node_modules")) return null;
      // 投稿サイトでは下の階層に置かれるため、ルート絶対パスでは画像もリンクも解決できない
      return code
        .replaceAll('"/icon-512.png"', '"./icon-512.png"')
        .replaceAll('href="/tools/weak-key-practice.html"', 'href="./"');
    },
    generateBundle(_options, bundle) {
      this.emitFile({ type: "asset", fileName: "icon-512.png", source: readFileSync(r("public/icon-512.png")) });
      // 外部通信のコードが紛れ込んだらビルドを失敗させる
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk") continue;
        const found = file.code.match(/\bfetch\(|sendBeacon|XMLHttpRequest|WebSocket|"\/api\/|googlesyndication|_vercel/);
        if (found) this.error(`投稿サイト版に外部通信のコードが入っています: ${found[0]} (${file.fileName})`);
      }
    },
  };
}

export default defineConfig({
  root: r("portal"),
  base: "./",
  publicDir: false,
  plugins: [portalOnly(), react()],
  build: {
    outDir: r("dist-portal"),
    emptyOutDir: true,
    assetsDir: "assets",
    modulePreload: false,
  },
  resolve: {
    alias: {
      "@type-burst/typing-engine": r("../../packages/typing-engine/src/index.ts"),
      "@type-burst/game-core": r("../../packages/game-core/src/index.ts"),
      "@type-burst/phrase-content": r("../../packages/phrase-content/src/index.ts"),
      "@type-burst/progression": r("../../packages/progression/src/index.ts"),
    },
  },
});
