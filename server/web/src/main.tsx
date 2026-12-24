import {installReaderRequests} from './lib/reader-request';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import {Initialization} from './components/initialization';
import {installReaderDiagnostics} from './lib/reader-diagnostics';
import './index.css';

installReaderRequests();
installReaderDiagnostics();
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Initialization><App /></Initialization></React.StrictMode>,
);
