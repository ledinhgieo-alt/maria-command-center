/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Token theo bộ mockup V2.0
        brand: { 50: '#eef5f0', 100: '#e9f1ec', 200: '#c6dec7', 300: '#97bba4', 400: '#5f9a74', 500: '#388053', 600: '#2b6c47', 700: '#1f5a3d', 800: '#174d37', 900: '#123d2c' },
        ink: { 50: '#f5f6f5', 100: '#eef1ee', 200: '#dbe4db', 300: '#c3ccc5', 400: '#8a968e', 500: '#66766b', 600: '#4f5d54', 700: '#37453c', 800: '#17261d', 900: '#0f1a13' },
        okc: { bg: '#e5f1e8', fg: '#23683f' },
        warnc: { bg: '#fff2db', fg: '#946017', num: '#a76612' },
        errc: { bg: '#fae9e7', fg: '#b83a37' },
        infoc: { bg: '#e8f0fb', fg: '#2c63a8' },
      },
      fontFamily: { sans: ['Inter', '"Be Vietnam Pro"', 'system-ui', 'sans-serif'] },
      borderRadius: { card: '10px' },
    },
  },
  plugins: [],
}
