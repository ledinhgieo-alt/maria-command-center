/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: { 50: '#eef7f3', 100: '#d5ece2', 200: '#aad9c5', 300: '#75bfa1', 400: '#45a07e', 500: '#2b8464', 600: '#1f6a50', 700: '#1a5542', 800: '#164537', 900: '#12392e' },
        ink: { 50: '#f7f8f9', 100: '#eef0f2', 200: '#dde1e5', 300: '#c2c8cf', 400: '#8d96a1', 500: '#646d78', 600: '#4b535d', 700: '#373d45', 800: '#23282e', 900: '#15181c' },
      },
      fontFamily: { sans: ['"Be Vietnam Pro"', 'system-ui', 'sans-serif'] },
    },
  },
  plugins: [],
}
