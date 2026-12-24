import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@bento/core-domain'] })],
    // O `module` do package.json dele (6.0.0) aponta para um arquivo que não vem no pacote.
    resolve: { alias: { '@xterm/headless': '@xterm/headless/lib-headless/xterm-headless.mjs' } },
    build: {
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, 'src/main/bootstrap/index.ts'),
          // Processo à parte que guarda os terminais no Windows (roda só com o Node, sem o Electron).
          sessionService: path.resolve(__dirname, 'src/main/bootstrap/sessionService.ts')
        },
        // Tem binário por sistema: fica em node_modules.
        external: ['node-pty']
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@bento/core-domain'] })],
    build: {
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, 'src/preload/index.ts'),
          // Preload da view do Theia (aba Navegador). Não compartilha módulos com o index:
          // preload com sandbox não carrega chunks.
          ideView: path.resolve(__dirname, 'src/preload/ideView.ts')
        }
      }
    }
  },
  renderer: {
    plugins: [react()],
    resolve: {
      alias: {
        '@bento/core-domain': path.resolve(__dirname, '../core-domain/src/index.ts')
      }
    }
  }
});
