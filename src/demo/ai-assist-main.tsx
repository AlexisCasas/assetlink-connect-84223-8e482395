// Entrada de la demo local (`vite` en /demo-asistente-ia.html). En Preview la sirve main.tsx; ver AiAssistDemo.tsx.
import {createRoot} from 'react-dom/client';
import '../index.css';
import AiAssistDemo from './AiAssistDemo';

createRoot(document.getElementById('root')!).render(<AiAssistDemo/>);
