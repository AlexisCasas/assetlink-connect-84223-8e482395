import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

const root = createRoot(document.getElementById("root")!);
// Demo de cotización asistida: solo builds Preview. En producción __ROMAX_PREVIEW_DEMO__ es false y esta rama (con su
// importación) desaparece del paquete. No monta App: ni sesión, ni Supabase.
if (__ROMAX_PREVIEW_DEMO__ && window.location.pathname.replace(/\/+$/, '') === '/demo-cotizacion-asistida') {
  void import('./demo/AiAssistDemo').then(({ default: Demo }) => root.render(<Demo />));
} else {
  root.render(<App />);
}
