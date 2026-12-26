import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ToastProvider } from './state/ToastContext';
import { WorkshopProvider } from './state/WorkshopContext';
import './styles/tokens.css';
import './styles/app.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('找不到 #root 挂载节点');
}

createRoot(container).render(
  <StrictMode>
    <ToastProvider>
      <WorkshopProvider>
        <App />
      </WorkshopProvider>
    </ToastProvider>
  </StrictMode>,
);
