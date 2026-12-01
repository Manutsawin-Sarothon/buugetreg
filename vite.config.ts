import {defineConfig} from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({plugins:[react(),tailwindcss()],build:{rollupOptions:{output:{manualChunks:{react:['react','react-dom'],motion:['motion/react'],ui:['@radix-ui/react-dialog'],data:['zod','@tanstack/react-query']}}}},test:{environment:'jsdom',include:['tests/frontend/**/*.test.ts','tests/frontend/**/*.test.tsx'],setupFiles:['./tests/frontend/setup.ts']}});
