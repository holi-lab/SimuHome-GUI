import { defineConfig } from "vite";

export default defineConfig({
  base: "/virtual-home/",
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8000",
      "/virtual-home-assets": "http://127.0.0.1:8000",
    },
  },
});
