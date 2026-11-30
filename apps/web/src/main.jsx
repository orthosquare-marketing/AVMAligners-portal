import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// No router. The menu comes from the spine and the screen is held in state;
// a route table here would be a second copy of the module list to keep in
// step with constants.js.
createRoot(document.getElementById('root')).render(<App />);
