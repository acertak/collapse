import { defineConfig, type Plugin } from 'vite'

// These unused shader chunks reference external shader examples. Keep the
// include keys so Three.js can still expand its built-in shader templates.
function omitUnusedShaderChunks(): Plugin {
  return {
    name: 'omit-unused-shader-chunks',
    apply: 'build',
    transform(source, id) {
      if (!id.endsWith('/three/build/three.module.js')) return
      const names = [
        'dithering_fragment',
        'dithering_pars_fragment',
        'transmission_fragment',
        'transmission_pars_fragment',
      ]
      for (const name of names) {
        const definition = new RegExp('^var ' + name + ' = ".*";$', 'm')
        if (!definition.test(source)) this.error('Review Three.js shader sources after upgrade: ' + name)
        source = source.replace(definition, 'var ' + name + ' = "";')
      }
      return { code: source, map: null }
    },
  }
}

export default defineConfig({
  plugins: [omitUnusedShaderChunks()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 750,
    rolldownOptions: {
      output: { comments: { legal: true }, postBanner: '/*! License notices: /THIRD_PARTY_NOTICES.txt */' },
    },
  },
  server: { proxy: { '/api': { target: 'http://127.0.0.1:8794', ws: true } } },
})
