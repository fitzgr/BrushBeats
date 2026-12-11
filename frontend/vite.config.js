/* global process */
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'fs'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)))
const englishTranslations = JSON.parse(readFileSync(new URL('./public/locales/en/translation.json', import.meta.url)))

const repositoryName = process.env.GITHUB_REPOSITORY?.split('/')[1]
const defaultBasePath = repositoryName ? `/${repositoryName}/` : '/BrushBeats/'

// https://vite.dev/config/
export default defineConfig({
  base: process.env.VITE_BASE_PATH || defaultBasePath,
  // App modes use query parameters. Missing paths should return HTTP 404.
  appType: 'mpa',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __ENGLISH_TRANSLATIONS__: JSON.stringify(englishTranslations)
  },
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
})
