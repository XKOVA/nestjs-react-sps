import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Bootstrap } from './app/Bootstrap.js';
import { NotificationsProvider } from './components/Notifications.js';
import { DemoTourProvider } from './components/DemoTour.js';
import './style.css';
import './experience.css';
import './tour.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <NotificationsProvider>
      <DemoTourProvider mode="sandbox">
        <Bootstrap />
      </DemoTourProvider>
    </NotificationsProvider>
  </StrictMode>,
);
