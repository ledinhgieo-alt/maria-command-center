import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App'
import { bootstrapBackend } from './lib/db'

const root = createRoot(document.getElementById('root')!)
root.render(<div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', fontFamily: 'Inter, sans-serif', color: '#66766b' }}>Đang tải MARIA COMMAND CENTER…</div>)

bootstrapBackend()
  .then(() => root.render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  ))
  .catch((e) => root.render(
    <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', fontFamily: 'Inter, sans-serif', padding: 24, textAlign: 'center' }}>
      <div><h1 style={{ fontSize: 20, fontWeight: 700, color: '#17261d' }}>Không kết nối được máy chủ</h1><p style={{ color: '#66766b', marginTop: 8 }}>{String(e?.message ?? e)}</p><button style={{ marginTop: 16, padding: '8px 16px', background: '#174d37', color: 'white', borderRadius: 8 }} onClick={() => location.reload()}>Thử lại</button></div>
    </div>,
  ))
