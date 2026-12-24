import { defineConfig } from 'vite';
// "npm run build:widget": đóng gói khung chat cho khách (frontend/widget/widget.ts) thành frontend/public/widget.js
export default defineConfig({
  publicDir: false,
  build: {
    lib: {
      entry: 'frontend/widget/widget.ts',
      name: 'HostIAWidget',
      formats: ['iife'],
      fileName: () => 'widget.js',
    },
    outDir: 'frontend/public',
    emptyOutDir: false,
    target: 'es2022',
  },
});
