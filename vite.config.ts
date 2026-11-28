import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({root:'src/web',plugins:[react(),tailwindcss()],server:{port:Number(process.env.VITE_PORT || 5173),strictPort:true,proxy:{'/api':`http://127.0.0.1:${process.env.PORT || 4310}`}},build:{outDir:'../../dist',emptyOutDir:true}});
